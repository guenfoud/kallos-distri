package com.sgdl.app.sync

import com.sgdl.app.data.api.ApiException
import com.sgdl.app.data.api.EntityPage
import com.sgdl.app.data.api.NetworkException
import com.sgdl.app.data.api.OpError
import com.sgdl.app.data.api.OpResult
import com.sgdl.app.data.api.PullResponse
import com.sgdl.app.data.api.PushOp
import com.sgdl.app.data.api.PushResponse
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.IOException

private class FakeOp(
    val seq: Long,
    var clientUuid: String,
    val opType: String,
    val entityId: String?,
    val refs: List<String> = emptyList(),
    var status: String = SyncEngine.STATUS_PENDING,
    var errorCode: String? = null,
) {
    fun queued() = QueuedOp(seq, clientUuid, opType, "{}", entityId, refs, "2026-12-16T10:00:00.000Z")
}

private class FakeLocal(vararg ops: FakeOp) : SyncLocal {
    val ops = ops.toMutableList()
    val meta = HashMap<String, String>()
    val pulled = ArrayList<Triple<String, Int, Set<String>>>()
    val fetched = ArrayList<Pair<String, String>>()

    fun op(seq: Long) = ops.firstOrNull { it.seq == seq }

    override suspend fun resetSyncing() {
        ops.filter { it.status == SyncEngine.STATUS_SYNCING }.forEach { it.status = SyncEngine.STATUS_PENDING }
    }

    override suspend fun pendingOps(limit: Int) =
        ops.filter { it.status == SyncEngine.STATUS_PENDING }.sortedBy { it.seq }.take(limit).map { it.queued() }

    override suspend fun markSyncing(seqs: List<Long>) {
        ops.filter { it.seq in seqs }.forEach { it.status = SyncEngine.STATUS_SYNCING }
    }

    override suspend fun markApplied(op: QueuedOp) {
        ops.removeAll { it.seq == op.seq }
    }

    override suspend fun markRetry(op: QueuedOp, code: String, message: String) {
        op(op.seq)!!.apply { status = SyncEngine.STATUS_PENDING; errorCode = code }
    }

    override suspend fun markFailed(op: QueuedOp, status: String, code: String, message: String, details: String?) {
        op(op.seq)!!.apply { this.status = status; errorCode = code }
    }

    override suspend fun dependents(id: String, afterSeq: Long) =
        ops.filter { it.status == SyncEngine.STATUS_PENDING && it.seq > afterSeq && (it.entityId == id || id in it.refs) }
            .sortedBy { it.seq }.map { it.queued() }

    override suspend fun busyEntityIds() =
        ops.filter { it.status == SyncEngine.STATUS_PENDING || it.status == SyncEngine.STATUS_SYNCING }.mapNotNull { it.entityId }.toSet()

    override suspend fun meta(key: String) = meta[key]

    override suspend fun setMeta(key: String, value: String) {
        meta[key] = value
    }

    override suspend fun applyPulled(entity: String, rows: List<JsonObject>, skipIds: Set<String>) {
        pulled += Triple(entity, rows.size, skipIds)
    }

    override suspend fun applyFetched(entity: String, id: String, row: JsonObject?) {
        fetched += entity to id
    }
}

private class FakeRemote : SyncRemote {
    val pushed = ArrayList<List<PushOp>>()
    val pulls = ArrayList<Pair<String?, String?>>()
    var onPush: (List<PushOp>) -> PushResponse = { ops -> PushResponse(ops.map { OpResult(it.clientOpId, "applied", it.clientOpId) }) }
    var pages: MutableList<() -> PullResponse> = mutableListOf({ PullResponse(serverTime = "T1") })
    val fetches = ArrayList<Pair<String, String>>()

    override suspend fun push(ops: List<PushOp>): PushResponse {
        pushed += ops
        return onPush(ops)
    }

    override suspend fun pull(entities: String, since: String?, cursors: String?, limit: Int): PullResponse {
        pulls += since to cursors
        return pages.removeAt(0)()
    }

    override suspend fun fetch(entity: String, id: String): JsonObject? {
        fetches += entity to id
        return JsonObject(mapOf("id" to JsonPrimitive(id)))
    }
}

private fun engine(remote: FakeRemote, local: FakeLocal) =
    SyncEngine(remote, local, now = { "NOW" }, dispatcher = Dispatchers.Unconfined)

private fun rejected(id: String, code: String, retryable: Boolean = false) =
    OpResult(id, "rejected", error = OpError(code, "refused", retryable = retryable))

class SyncEngineTest {
    @Test
    fun appliedAndDuplicateResultsLeaveTheQueue() = runTest {
        val local = FakeLocal(FakeOp(1, "a", "market.create", "m1"), FakeOp(2, "b", "market.create", "m2"))
        val remote = FakeRemote().apply {
            onPush = { listOf(OpResult("a", "applied", "m1"), OpResult("b", "duplicate", "m2")).let { PushResponse(it) } }
        }
        val outcome = engine(remote, local).run()
        assertEquals(SyncOutcome.Done(applied = 2, refused = 0, pulledRows = 0), outcome)
        assertTrue(local.ops.isEmpty())
        assertEquals(1, remote.pushed.size) // independent ops travel together
        assertEquals("NOW", local.meta[SyncEngine.META_LAST_SYNC])
    }

    @Test
    fun retryableRejectionKeepsTheSameOpIdForLater() = runTest {
        val local = FakeLocal(FakeOp(1, "a", "payment.create", "pay1", listOf("inv1")))
        val remote = FakeRemote().apply { onPush = { PushResponse(listOf(rejected("a", "INTERNAL", retryable = true))) } }
        engine(remote, local).run()
        val op = local.op(1)!!
        assertEquals(SyncEngine.STATUS_PENDING, op.status)
        assertEquals("a", op.clientUuid)
        assertEquals(1, remote.pushed.size) // no busy loop within one run
    }

    @Test
    fun refusedFinancialOpIsKeptAndLoggedNotDropped() = runTest {
        val local = FakeLocal(FakeOp(1, "a", "payment.create", "pay1", listOf("inv1")))
        val remote = FakeRemote().apply { onPush = { PushResponse(listOf(rejected("a", "OVERPAYMENT"))) } }
        val outcome = engine(remote, local).run() as SyncOutcome.Done
        assertEquals(1, outcome.refused)
        assertEquals(SyncEngine.STATUS_FAILED, local.op(1)!!.status)
        assertEquals("OVERPAYMENT", local.op(1)!!.errorCode)
        assertEquals(listOf("payments" to "pay1"), local.fetched) // the screen shows the server truth
    }

    @Test
    fun versionConflictStopsLaterEditsOfTheSameOrder() = runTest {
        // Two offline edits of one order: the second expects the version the first would create.
        val local = FakeLocal(
            FakeOp(1, "e1", "order.update", "o1"),
            FakeOp(2, "e2", "order.update", "o1"),
            FakeOp(3, "c1", "order.cancel", "o1"),
        )
        val remote = FakeRemote().apply {
            onPush = { ops -> PushResponse(ops.map { OpResult(it.clientOpId, "conflict", error = OpError("VERSION_CONFLICT", "stale")) }) }
        }
        engine(remote, local).run()
        assertEquals(listOf(listOf("e1")), remote.pushed.map { batch -> batch.map { it.clientOpId } }) // e2 and c1 never sent
        assertEquals(SyncEngine.STATUS_CONFLICT, local.op(1)!!.status)
        assertEquals(SyncEngine.DEPENDS_ON_FAILED_OP, local.op(2)!!.errorCode)
        assertEquals(SyncEngine.DEPENDS_ON_FAILED_OP, local.op(3)!!.errorCode)
        assertEquals(listOf("orders" to "o1"), remote.fetches)
    }

    @Test
    fun dependentsAreHeldBackTransitively() = runTest {
        val local = FakeLocal(
            FakeOp(1, "m", "market.create", "m1"),
            FakeOp(2, "v", "visit.checkin", "v1", listOf("m1")),
            FakeOp(3, "out", "visit.checkout", "v1"),
            FakeOp(4, "other", "market.create", "m2"),
        )
        val remote = FakeRemote().apply {
            onPush = { ops -> PushResponse(ops.map { if (it.clientOpId == "m") rejected("m", "DUPLICATE_WARNING") else OpResult(it.clientOpId, "applied", "x") }) }
        }
        engine(remote, local).run()
        assertEquals(SyncEngine.STATUS_FAILED, local.op(1)!!.status)
        assertEquals(SyncEngine.DEPENDS_ON_FAILED_OP, local.op(2)!!.errorCode)
        assertEquals(SyncEngine.DEPENDS_ON_FAILED_OP, local.op(3)!!.errorCode)
        assertNull(local.op(4)) // an unrelated operation still goes through
        assertTrue(remote.pushed.flatten().none { it.clientOpId == "v" || it.clientOpId == "out" })
    }

    @Test
    fun batchesAreCutBeforeAnOpThatNeedsAnEarlierRecord() {
        fun q(seq: Long, entity: String?, vararg refs: String) = QueuedOp(seq, "op$seq", "x.y", "{}", entity, refs.toList(), "t")
        val batch = SyncEngine.cutBatch(listOf(q(1, "m1"), q(2, "p9"), q(3, "o1", "m1"), q(4, "m3")))
        assertEquals(listOf(1L, 2L), batch.map { it.seq })
        assertEquals(listOf(1L), SyncEngine.cutBatch(listOf(q(1, "o1"), q(2, "o1"))).map { it.seq })
        assertEquals(listOf(1L, 2L, 3L), SyncEngine.cutBatch(listOf(q(1, "a"), q(2, "b"), q(3, "c"))).map { it.seq })
    }

    @Test
    fun offlinePushPutsOpsBackUnchanged() = runTest {
        val local = FakeLocal(FakeOp(1, "a", "order.create", "o1", listOf("m1")))
        val remote = FakeRemote().apply { onPush = { throw NetworkException(IOException("offline")) } }
        assertEquals(SyncOutcome.Offline, engine(remote, local).run())
        assertEquals(SyncEngine.STATUS_PENDING, local.op(1)!!.status)
        assertEquals("a", local.op(1)!!.clientUuid)
        assertNull(local.meta[SyncEngine.META_LAST_SYNC])
    }

    @Test
    fun expiredSessionIsReportedAsAuthRequired() = runTest {
        val local = FakeLocal(FakeOp(1, "a", "market.create", "m1"))
        val remote = FakeRemote().apply { onPush = { throw ApiException(401, "TOKEN_REVOKED", "revoked") } }
        assertEquals(SyncOutcome.AuthRequired("TOKEN_REVOKED"), engine(remote, local).run())
        assertEquals(SyncEngine.STATUS_PENDING, local.op(1)!!.status)
    }

    @Test
    fun pullFollowsCursorsAndAdvancesOnlyAfterACompletePull() = runTest {
        val local = FakeLocal(FakeOp(1, "a", "order.update", "o1")).apply { meta[SyncEngine.META_PULL_SINCE] = "T0" }
        val row = JsonObject(mapOf("id" to JsonPrimitive("o2")))
        val remote = FakeRemote().apply {
            onPush = { PushResponse(listOf(rejected("a", "INTERNAL", retryable = true))) } // stays pending → busy
            pages = mutableListOf(
                { PullResponse("T1", mapOf("orders" to EntityPage(listOf(row), hasMore = true)), hasMore = true, cursors = "c1") },
                { PullResponse("T2", mapOf("orders" to EntityPage(listOf(row, row))), hasMore = false) },
            )
        }
        engine(remote, local).run()
        assertEquals(listOf<Pair<String?, String?>>("T0" to null, "T0" to "c1"), remote.pulls)
        assertEquals("T1", local.meta[SyncEngine.META_PULL_SINCE]) // the first page's server time
        assertEquals(listOf(1, 2), local.pulled.map { it.second })
        assertTrue(local.pulled.all { "o1" in it.third }) // a record with a queued edit is not overwritten
    }

    @Test
    fun interruptedPullRestartsFromTheSamePoint() = runTest {
        val local = FakeLocal().apply { meta[SyncEngine.META_PULL_SINCE] = "T0" }
        val remote = FakeRemote().apply {
            pages = mutableListOf(
                { PullResponse("T1", emptyMap(), hasMore = true, cursors = "c1") },
                { throw NetworkException(IOException("lost")) },
            )
        }
        assertEquals(SyncOutcome.Offline, engine(remote, local).run())
        assertEquals("T0", local.meta[SyncEngine.META_PULL_SINCE])
    }
}
