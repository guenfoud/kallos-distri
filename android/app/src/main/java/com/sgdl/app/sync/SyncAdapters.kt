package com.sgdl.app.sync

import androidx.room.withTransaction
import com.sgdl.app.core.Time
import com.sgdl.app.data.api.ApiClient
import com.sgdl.app.data.api.ApiException
import com.sgdl.app.data.api.CategoryDto
import com.sgdl.app.data.api.InvoiceDto
import com.sgdl.app.data.api.MarketDto
import com.sgdl.app.data.api.MarketPriceDto
import com.sgdl.app.data.api.NoteDto
import com.sgdl.app.data.api.OrderDto
import com.sgdl.app.data.api.PaymentDto
import com.sgdl.app.data.api.ProductDto
import com.sgdl.app.data.api.PullResponse
import com.sgdl.app.data.api.PushOp
import com.sgdl.app.data.api.PushRequest
import com.sgdl.app.data.api.PushResponse
import com.sgdl.app.data.api.VisitDto
import com.sgdl.app.data.api.apiCall
import com.sgdl.app.data.db.AppDatabase
import com.sgdl.app.data.db.ConflictEntity
import com.sgdl.app.data.db.SyncMetaEntity
import com.sgdl.app.data.db.SyncOpEntity
import com.sgdl.app.data.db.toEntity
import kotlinx.serialization.KSerializer
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.jsonPrimitive

class ApiSyncRemote(private val client: ApiClient) : SyncRemote {
    private val json get() = client.json

    override suspend fun push(ops: List<PushOp>): PushResponse = apiCall(json) { client.api.push(PushRequest(ops)) }

    override suspend fun pull(entities: String, since: String?, cursors: String?, limit: Int): PullResponse =
        apiCall(json) { client.api.pull(entities, since, cursors, limit) }

    override suspend fun fetch(entity: String, id: String): JsonObject? = try {
        apiCall(json) {
            when (entity) {
                "orders" -> client.api.order(id)
                "markets" -> client.api.market(id)
                "visits" -> client.api.visit(id)
                "payments" -> client.api.payment(id)
                else -> null
            }
        }
    } catch (e: ApiException) {
        if (e.status == 404 || e.status == 403) null else throw e
    }
}

fun SyncOpEntity.toQueued() = QueuedOp(
    seq = seq,
    clientUuid = clientUuid,
    opType = opType,
    payload = payload,
    entityId = entityId,
    refs = refs.split(',').filter { it.isNotBlank() },
    createdAt = createdAt,
)

class RoomSyncLocal(private val db: AppDatabase, private val json: Json) : SyncLocal {
    private val dao = db.sync()

    override suspend fun resetSyncing() = dao.resetSyncing()

    override suspend fun pendingOps(limit: Int) = dao.pending(limit).map { it.toQueued() }

    override suspend fun markSyncing(seqs: List<Long>) = dao.setStatus(seqs, SyncEngine.STATUS_SYNCING, Time.nowIso())

    override suspend fun markApplied(op: QueuedOp) = dao.delete(op.seq)

    override suspend fun markRetry(op: QueuedOp, code: String, message: String) =
        dao.setResult(op.seq, SyncEngine.STATUS_PENDING, code, message, null, Time.nowIso())

    override suspend fun markFailed(op: QueuedOp, status: String, code: String, message: String, details: String?) {
        val now = Time.nowIso()
        db.withTransaction {
            dao.setResult(op.seq, status, code, message, details, now)
            dao.logConflict(
                ConflictEntity(
                    clientUuid = op.clientUuid, opType = op.opType, payload = op.payload, errorCode = code,
                    message = message, details = details, createdAt = now,
                ),
            )
        }
    }

    override suspend fun dependents(id: String, afterSeq: Long) = dao.dependents(id, afterSeq).map { it.toQueued() }

    override suspend fun busyEntityIds(): Set<String> = dao.busyEntityIds().toSet()

    override suspend fun meta(key: String): String? = dao.meta(key)

    override suspend fun setMeta(key: String, value: String) = dao.setMeta(SyncMetaEntity(key, value))

    private fun JsonObject.isDeleted() = this["deleted"]?.jsonPrimitive?.booleanOrNull == true

    private fun <T> decode(serializer: KSerializer<T>, rows: List<JsonObject>): List<T> =
        rows.mapNotNull { row ->
            try {
                json.decodeFromJsonElement(serializer, row)
            } catch (_: Exception) {
                null // one malformed row must not block the whole sync
            }
        }

    private fun JsonObject.id(): String? = this["id"]?.jsonPrimitive?.content

    override suspend fun applyPulled(entity: String, rows: List<JsonObject>, skipIds: Set<String>) {
        val (gone, live) = rows.partition { it.isDeleted() }
        val keep = live.filter { it.id() !in skipIds }
        val goneIds = gone.mapNotNull { it.id() }.filter { it !in skipIds }
        db.withTransaction {
            when (entity) {
                "markets" -> {
                    if (goneIds.isNotEmpty()) db.markets().delete(goneIds)
                    db.markets().upsert(decode(MarketDto.serializer(), keep).map { it.toEntity() })
                }
                "notes" -> {
                    if (goneIds.isNotEmpty()) db.notes().delete(goneIds)
                    db.notes().upsert(decode(NoteDto.serializer(), keep).map { it.toEntity() })
                }
                "visits" -> db.visits().upsert(decode(VisitDto.serializer(), keep).map { it.toEntity() })
                "products" -> db.products().upsert(decode(ProductDto.serializer(), keep).map { it.toEntity() })
                "categories" -> db.categories().upsert(decode(CategoryDto.serializer(), keep).map { it.toEntity() })
                "market_prices" -> db.marketPrices().upsert(decode(MarketPriceDto.serializer(), keep).map { it.toEntity() })
                "orders" -> db.orders().upsert(decode(OrderDto.serializer(), keep).map { it.toEntity(json) })
                "invoices" -> db.invoices().upsert(decode(InvoiceDto.serializer(), keep).map { it.toEntity() })
                "payments" -> db.payments().upsert(decode(PaymentDto.serializer(), keep).map { it.toEntity() })
            }
        }
    }

    override suspend fun applyFetched(entity: String, id: String, row: JsonObject?) {
        if (row != null) {
            applyPulled(entity, listOf(row), emptySet())
            return
        }
        // Gone for this account. A record created on this device stays visible (flagged by its
        // failed operation in the sync screen) until the person dismisses that operation.
        db.withTransaction {
            when (entity) {
                "markets" -> db.markets().get(id)?.takeIf { !it.localOnly }?.let { db.markets().delete(listOf(id)) }
                "orders" -> db.orders().get(id)?.takeIf { !it.localOnly }?.let { db.orders().delete(listOf(id)) }
                "visits" -> db.visits().get(id)?.takeIf { !it.localOnly }?.let { db.visits().delete(listOf(id)) }
            }
        }
    }
}
