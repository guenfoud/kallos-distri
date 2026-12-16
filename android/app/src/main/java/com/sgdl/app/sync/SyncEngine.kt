package com.sgdl.app.sync

import com.sgdl.app.core.Time
import com.sgdl.app.data.api.ApiException
import com.sgdl.app.data.api.NetworkException
import com.sgdl.app.data.api.PullResponse
import com.sgdl.app.data.api.PushOp
import com.sgdl.app.data.api.PushResponse
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.withContext
import kotlinx.coroutines.sync.withLock
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject

/** One queued operation, as the engine sees it. */
data class QueuedOp(
    val seq: Long,
    val clientUuid: String,
    val opType: String,
    val payload: String,
    val entityId: String?,
    val refs: List<String>,
    val createdAt: String,
)

/** The server side of sync (implemented over Retrofit; faked in unit tests). */
interface SyncRemote {
    suspend fun push(ops: List<PushOp>): PushResponse

    suspend fun pull(entities: String, since: String?, cursors: String?, limit: Int): PullResponse

    /** A fresh copy of one record, or null when it does not exist or is not visible (404 / 403). */
    suspend fun fetch(entity: String, id: String): JsonObject?
}

/** The device side of sync (implemented over Room; faked in unit tests). */
interface SyncLocal {
    suspend fun resetSyncing()
    suspend fun pendingOps(limit: Int): List<QueuedOp>
    suspend fun markSyncing(seqs: List<Long>)

    /** The server applied it (or had already applied it): remove it from the queue. */
    suspend fun markApplied(op: QueuedOp)

    /** Temporary failure: keep it pending with the SAME op id (the server did not record it). */
    suspend fun markRetry(op: QueuedOp, code: String, message: String)

    /** Refused (status "failed") or VERSION_CONFLICT (status "conflict"): kept and logged, never dropped. */
    suspend fun markFailed(op: QueuedOp, status: String, code: String, message: String, details: String?)

    suspend fun dependents(id: String, afterSeq: Long): List<QueuedOp>
    suspend fun busyEntityIds(): Set<String>
    suspend fun meta(key: String): String?
    suspend fun setMeta(key: String, value: String)

    /** Upserts pulled rows; rows whose id is in [skipIds] (local changes not yet sent) are left alone. */
    suspend fun applyPulled(entity: String, rows: List<JsonObject>, skipIds: Set<String>)

    /** Replaces one record with the server copy ([row] null: it no longer exists for this account). */
    suspend fun applyFetched(entity: String, id: String, row: JsonObject?)
}

sealed interface SyncOutcome {
    data class Done(val applied: Int, val refused: Int, val pulledRows: Int) : SyncOutcome
    data object Offline : SyncOutcome
    data class AuthRequired(val code: String) : SyncOutcome
    data class ServerError(val code: String, val message: String) : SyncOutcome
}

/**
 * Push, then pull.
 *
 * Push sends queued operations in creation order, in batches that never contain an
 * operation needing a record created or changed earlier in the same batch: if the
 * earlier one is refused, the later one is not sent with stale assumptions (an
 * order.update based on a refused edit would otherwise pass the version check).
 * A refused or conflicting operation stays in the queue as failed/conflict and is
 * logged; its dependents are marked failed without being sent; the affected record is
 * re-read from the server so the screen shows the truth.
 *
 * Pull reads every entity since the previous pull's server time (the server re-reads a
 * 60-second window), page by page with keyset cursors.
 */
class SyncEngine(
    private val remote: SyncRemote,
    private val local: SyncLocal,
    private val now: () -> String = { Time.nowIso() },
    private val dispatcher: CoroutineDispatcher = Dispatchers.IO,
) {
    private val mutex = Mutex()
    private val json = Json

    private val _running = MutableStateFlow(false)
    val running: StateFlow<Boolean> = _running.asStateFlow()

    private val _lastOutcome = MutableStateFlow<SyncOutcome?>(null)
    val lastOutcome: StateFlow<SyncOutcome?> = _lastOutcome.asStateFlow()

    suspend fun run(): SyncOutcome = mutex.withLock {
        _running.value = true
        try {
            val outcome = withContext(dispatcher) { runLocked() }
            _lastOutcome.value = outcome
            outcome
        } finally {
            _running.value = false
        }
    }

    private suspend fun runLocked(): SyncOutcome {
        local.resetSyncing()
        return try {
            val (applied, refused) = pushAll()
            val pulled = pullAll()
            local.setMeta(META_LAST_SYNC, now())
            SyncOutcome.Done(applied, refused, pulled)
        } catch (e: NetworkException) {
            SyncOutcome.Offline
        } catch (e: ApiException) {
            if (e.status == 401 || e.code == "MUST_CHANGE_PASSWORD" || e.code == "LEGAL_ACCEPTANCE_REQUIRED") {
                SyncOutcome.AuthRequired(e.code)
            } else {
                SyncOutcome.ServerError(e.code, e.message)
            }
        }
    }

    private suspend fun pushAll(): Pair<Int, Int> {
        var applied = 0
        var refused = 0
        repeat(MAX_PUSH_ROUNDS) {
            val pending = local.pendingOps(BATCH_SIZE)
            if (pending.isEmpty()) return applied to refused
            val batch = cutBatch(pending)
            local.markSyncing(batch.map { it.seq })
            val response = try {
                remote.push(batch.map { PushOp(it.clientUuid, it.opType, json.parseToJsonElement(it.payload), it.createdAt) })
            } catch (e: Exception) {
                local.resetSyncing() // nothing is lost: the same op ids are sent again later
                throw e
            }
            val results = response.results.associateBy { it.clientOpId }
            var retryLater = false
            val failed = ArrayList<Pair<QueuedOp, String>>()
            for (op in batch) {
                val r = results[op.clientUuid]
                when {
                    r == null -> {
                        local.markRetry(op, "NO_RESULT", "The server returned no result for this operation")
                        retryLater = true
                    }
                    r.status == "applied" || r.status == "duplicate" -> {
                        local.markApplied(op)
                        applied++
                    }
                    r.status == "rejected" && r.error?.retryable == true -> {
                        local.markRetry(op, r.error.code, r.error.message)
                        retryLater = true
                    }
                    else -> {
                        val status = if (r.status == "conflict") STATUS_CONFLICT else STATUS_FAILED
                        local.markFailed(op, status, r.error?.code ?: "REJECTED", r.error?.message ?: "", r.error?.details?.toString())
                        failed += op to status
                        refused++
                    }
                }
            }
            for ((op, status) in failed) {
                refused += failDependents(op, status)
                refreshRecord(op)
            }
            if (retryLater) return applied to refused // temporary server problem: try again on the next run
        }
        return applied to refused
    }

    /** Marks every later pending operation that needs [op]'s record (directly or transitively). */
    private suspend fun failDependents(op: QueuedOp, status: String): Int {
        val root = op.entityId ?: return 0
        var count = 0
        val queue = ArrayDeque<Pair<String, Long>>()
        queue.add(root to op.seq)
        while (queue.isNotEmpty()) {
            val (id, after) = queue.removeFirst()
            for (d in local.dependents(id, after)) {
                local.markFailed(d, status, DEPENDS_ON_FAILED_OP, "Not sent: an earlier operation it depends on was refused", null)
                count++
                d.entityId?.let { if (it != id) queue.add(it to d.seq) }
            }
        }
        return count
    }

    private suspend fun refreshRecord(op: QueuedOp) {
        val id = op.entityId ?: return
        val entity = entityOf(op.opType) ?: return
        val row = try {
            remote.fetch(entity, id)
        } catch (e: Exception) {
            return // best effort: the next pull or a later failure refreshes it
        }
        local.applyFetched(entity, id, row)
    }

    private suspend fun pullAll(): Int {
        val since = local.meta(META_PULL_SINCE)
        val busy = local.busyEntityIds()
        var cursors: String? = null
        var startedAt: String? = null
        var rows = 0
        var pages = 0
        var more: Boolean
        do {
            val page = remote.pull(ENTITIES.joinToString(","), since, cursors, PULL_LIMIT)
            if (startedAt == null) startedAt = page.serverTime
            for (entity in ENTITIES) {
                val list = page.entities[entity]?.rows.orEmpty()
                if (list.isNotEmpty()) {
                    local.applyPulled(entity, list, busy)
                    rows += list.size
                }
            }
            cursors = page.cursors
            more = page.hasMore
            pages++
        } while (more && pages < MAX_PULL_PAGES)
        // Advance only after a complete pull; an interrupted one restarts from the same point.
        if (!more) local.setMeta(META_PULL_SINCE, startedAt)
        return rows
    }

    companion object {
        const val STATUS_PENDING = "pending"
        const val STATUS_SYNCING = "syncing"
        const val STATUS_FAILED = "failed"
        const val STATUS_CONFLICT = "conflict"
        const val DEPENDS_ON_FAILED_OP = "DEPENDS_ON_FAILED_OP"

        const val META_PULL_SINCE = "pull_since"
        const val META_LAST_SYNC = "last_sync_at"

        const val BATCH_SIZE = 100
        const val PULL_LIMIT = 500
        private const val MAX_PUSH_ROUNDS = 50
        private const val MAX_PULL_PAGES = 200

        val ENTITIES = listOf("markets", "notes", "visits", "products", "categories", "market_prices", "orders", "invoices", "payments")

        /** Operations that carry expectedVersion and must never be sent after a refused edit of the same order. */
        val VERSION_CHECKED = setOf("order.update", "order.submit", "order.cancel")

        /** Operations about money: never discarded silently, dismissing them needs an explicit confirmation. */
        val FINANCIAL = setOf("order.create", "order.update", "order.cancel", "payment.create", "payment.correct")

        fun entityOf(opType: String): String? = when (opType.substringBefore('.')) {
            "market" -> "markets"
            "visit" -> "visits"
            "order" -> "orders"
            "payment" -> "payments"
            else -> null
        }

        /**
         * The longest prefix of [pending] (already in creation order) in which no operation
         * needs a record created or changed by an earlier operation of the same prefix.
         */
        fun cutBatch(pending: List<QueuedOp>): List<QueuedOp> {
            val touched = HashSet<String>()
            val out = ArrayList<QueuedOp>()
            for (op in pending) {
                val needs = op.refs + listOfNotNull(op.entityId)
                if (out.isNotEmpty() && needs.any { it in touched }) break
                out += op
                op.entityId?.let { touched += it }
            }
            return out
        }
    }
}
