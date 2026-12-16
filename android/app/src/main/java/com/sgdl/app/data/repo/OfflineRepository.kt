package com.sgdl.app.data.repo

import androidx.room.withTransaction
import com.sgdl.app.core.MoneyMath
import com.sgdl.app.core.Perms
import com.sgdl.app.core.Time
import com.sgdl.app.core.newUuid
import com.sgdl.app.data.db.AppDatabase
import com.sgdl.app.data.db.MarketEntity
import com.sgdl.app.data.db.NoteEntity
import com.sgdl.app.data.db.OrderEntity
import com.sgdl.app.data.db.OrderLine
import com.sgdl.app.data.db.PaymentEntity
import com.sgdl.app.data.db.SyncOpEntity
import com.sgdl.app.data.db.VisitEntity
import com.sgdl.app.data.db.decodeLines
import com.sgdl.app.data.db.encodeLines
import com.sgdl.app.data.session.SessionStore
import com.sgdl.app.sync.SyncEngine
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonObject
import kotlin.math.atan2
import kotlin.math.cos
import kotlin.math.sin
import kotlin.math.sqrt

/** A rule the app can check before queuing (the server checks it again). Code = error code. */
class LocalRuleException(val code: String) : Exception(code)

/**
 * Every change made in the app: written to the local mirror at once (so it shows offline)
 * and queued as one operation for /sync/push, in a single transaction.
 */
class OfflineRepository(
    private val db: AppDatabase,
    private val json: Json,
    private val session: SessionStore,
    private val onQueued: () -> Unit,
) {
    private val me get() = session.current?.user ?: throw LocalRuleException("UNAUTHENTICATED")

    suspend fun hasPendingOps(): Boolean = db.sync().pending(1).isNotEmpty()

    private suspend fun enqueue(type: String, payload: JsonObject, entityId: String?, refs: List<String> = emptyList()) {
        val now = Time.nowIso()
        db.sync().insert(
            SyncOpEntity(
                clientUuid = newUuid(), opType = type, payload = payload.toString(),
                status = SyncEngine.STATUS_PENDING, entityId = entityId, refs = refs.joinToString(","),
                createdAt = now, updatedAt = now,
            ),
        )
    }

    // ── markets ──────────────────────────────────────────────────────────────

    /** Active local markets that look like the same shop: same name, same phone, or within 50 m. */
    suspend fun similarMarkets(input: MarketInput): List<MarketEntity> {
        val name = input.name.trim().lowercase()
        val phone = input.phone?.filter { it.isDigit() }.orEmpty()
        return db.markets().active().filter { m ->
            m.name.trim().lowercase() == name ||
                (phone.length >= 6 && m.phone?.filter { it.isDigit() } == phone) ||
                (input.lat != null && input.lng != null && m.lat != null && m.lng != null &&
                    distanceMeters(input.lat, input.lng, m.lat, m.lng) <= 50.0)
        }
    }

    suspend fun createMarket(input: MarketInput, confirmDuplicate: Boolean): String {
        val id = newUuid()
        val now = Time.nowIso()
        db.withTransaction {
            db.markets().upsert(
                listOf(
                    MarketEntity(
                        id = id, name = input.name.trim(), phone = input.phone?.trim(), ownerName = input.ownerName?.trim(),
                        address = input.address?.trim(), wilaya = input.wilaya?.trim(), municipality = input.municipality?.trim(),
                        lat = input.lat, lng = input.lng, responsibleEmployeeId = input.responsibleEmployeeId,
                        createdById = me.id, isActive = true, updatedAt = now, localOnly = true,
                    ),
                ),
            )
            enqueue("market.create", Payloads.marketCreate(id, input, confirmDuplicate), id)
        }
        onQueued()
        return id
    }

    suspend fun addNote(marketId: String, content: String) {
        if (content.isBlank()) throw LocalRuleException("VALIDATION")
        val id = newUuid()
        val now = Time.nowIso()
        db.withTransaction {
            db.notes().upsert(listOf(NoteEntity(id, marketId, content.trim(), me.id, me.displayName, now, now, localOnly = true)))
            enqueue("market_note.create", Payloads.noteCreate(id, marketId, content), id, listOf(marketId))
        }
        onQueued()
    }

    // ── visits ───────────────────────────────────────────────────────────────

    suspend fun checkIn(marketId: String, lat: Double?, lng: Double?): String {
        val id = newUuid()
        val now = Time.nowIso()
        db.withTransaction {
            if (db.visits().open(me.id) != null) throw LocalRuleException("VISIT_ALREADY_OPEN")
            val market = db.markets().get(marketId) ?: throw LocalRuleException("NOT_FOUND")
            db.visits().upsert(
                listOf(VisitEntity(id, marketId, market.name, me.id, me.displayName, "open", now, null, null, null, now, localOnly = true)),
            )
            enqueue("visit.checkin", Payloads.visitCheckin(id, marketId, lat, lng), id, listOf(marketId))
        }
        onQueued()
        return id
    }

    suspend fun checkOut(visitId: String, result: String?, notes: String?) {
        val now = Time.nowIso()
        db.withTransaction {
            val v = db.visits().get(visitId) ?: throw LocalRuleException("NOT_FOUND")
            if (v.status != "open") throw LocalRuleException("VISIT_NOT_OPEN")
            db.visits().upsert(listOf(v.copy(status = "completed", checkOutAt = now, result = result, notes = notes?.trim(), updatedAt = now)))
            enqueue("visit.checkout", Payloads.visitCheckout(visitId, result, notes), visitId)
        }
        onQueued()
    }

    suspend fun cancelVisit(visitId: String, reason: String) {
        if (reason.isBlank()) throw LocalRuleException("VALIDATION")
        val now = Time.nowIso()
        db.withTransaction {
            val v = db.visits().get(visitId) ?: throw LocalRuleException("NOT_FOUND")
            if (v.status != "open") throw LocalRuleException("VISIT_NOT_OPEN")
            db.visits().upsert(listOf(v.copy(status = "cancelled", checkOutAt = now, updatedAt = now)))
            enqueue("visit.cancel", Payloads.visitCancel(visitId, reason), visitId)
        }
        onQueued()
    }

    // ── orders ───────────────────────────────────────────────────────────────

    /** Unit price an order line would get today: the market's price, else the base price. */
    suspend fun effectivePrices(marketId: String): Map<String, Long> =
        db.marketPrices().forMarket(marketId).associate { it.productId to it.priceCentimes }

    private fun totals(d: OrderDraft): MoneyMath.Totals {
        if (d.lines.isEmpty()) throw LocalRuleException("VALIDATION")
        if (d.lines.map { it.productId }.toSet().size != d.lines.size) throw LocalRuleException("VALIDATION")
        if (d.lines.any { it.qty < 1 || it.qty > 1_000_000 }) throw LocalRuleException("VALIDATION")
        return try {
            MoneyMath.orderTotals(d.lines.map { MoneyMath.Line(it.qty, it.unitPriceCentimes) }, d.discountType, d.discountValue)
        } catch (e: MoneyMath.MoneyException) {
            throw LocalRuleException(e.code)
        }
    }

    private fun linesJson(d: OrderDraft) =
        json.encodeLines(d.lines.map { OrderLine(it.productId, it.productName, it.qty, it.unitPriceCentimes, it.qty * it.unitPriceCentimes) })

    suspend fun createOrder(d: OrderDraft): String {
        val t = totals(d)
        val id = newUuid()
        val now = Time.nowIso()
        db.withTransaction {
            val market = db.markets().get(d.marketId) ?: throw LocalRuleException("NOT_FOUND")
            if (!market.isActive) throw LocalRuleException("MARKET_ARCHIVED")
            db.orders().upsert(
                listOf(
                    OrderEntity(
                        id = id, orderNumber = null, marketId = d.marketId, marketName = market.name, employeeId = me.id,
                        employeeName = me.displayName, status = "submitted", paymentMethod = d.paymentMethod,
                        discountType = d.discountType, discountValue = if (d.discountType == "none") 0 else d.discountValue,
                        subtotalCentimes = t.subtotalCentimes, discountCentimes = t.discountCentimes, totalCentimes = t.totalCentimes,
                        notes = d.notes?.trim()?.ifEmpty { null }, rejectionNote = null, cancelReason = null, version = 1,
                        invoiceId = null, invoiceNumber = null, deliveredAt = null, createdAt = now, updatedAt = now,
                        itemsJson = linesJson(d), localOnly = true,
                    ),
                ),
            )
            enqueue("order.create", Payloads.orderCreate(id, d), id, listOf(d.marketId))
        }
        onQueued()
        return id
    }

    private fun checkEditable(o: OrderEntity) {
        val u = me
        if (!Perms.editOrder(u.role, u.id, o.employeeId)) throw LocalRuleException("FORBIDDEN")
        if (o.status !in Perms.EDITABLE_ORDER_STATUSES) throw LocalRuleException("ORDER_NOT_EDITABLE")
    }

    /**
     * Queues an edit based on the version shown on screen. The local version is bumped so a
     * second offline edit expects the version the first one will create; if the first is
     * refused (409), the second is never sent (SyncEngine marks it as dependent).
     */
    suspend fun updateOrder(orderId: String, basedOnVersion: Int, d: OrderDraft) {
        val t = totals(d)
        val now = Time.nowIso()
        db.withTransaction {
            val o = db.orders().get(orderId) ?: throw LocalRuleException("NOT_FOUND")
            checkEditable(o)
            if (o.version != basedOnVersion) throw LocalRuleException("VERSION_CONFLICT")
            db.orders().upsert(
                listOf(
                    o.copy(
                        paymentMethod = d.paymentMethod, discountType = d.discountType,
                        discountValue = if (d.discountType == "none") 0 else d.discountValue,
                        subtotalCentimes = t.subtotalCentimes, discountCentimes = t.discountCentimes, totalCentimes = t.totalCentimes,
                        notes = d.notes?.trim()?.ifEmpty { null }, itemsJson = linesJson(d), version = o.version + 1, updatedAt = now,
                    ),
                ),
            )
            enqueue("order.update", Payloads.orderUpdate(orderId, o.version, d), orderId)
        }
        onQueued()
    }

    suspend fun resubmitOrder(orderId: String) {
        db.withTransaction {
            val o = db.orders().get(orderId) ?: throw LocalRuleException("NOT_FOUND")
            val u = me
            if (!Perms.resubmitOrder(u.role, u.id, o.employeeId)) throw LocalRuleException("FORBIDDEN")
            if (o.status != "rejected") throw LocalRuleException("INVALID_STATUS_TRANSITION")
            db.orders().upsert(listOf(o.copy(status = "submitted", rejectionNote = null, version = o.version + 1, updatedAt = Time.nowIso())))
            enqueue("order.submit", Payloads.orderSubmit(orderId, o.version), orderId)
        }
        onQueued()
    }

    suspend fun cancelOrder(orderId: String, reason: String?) {
        db.withTransaction {
            val o = db.orders().get(orderId) ?: throw LocalRuleException("NOT_FOUND")
            val u = me
            if (!Perms.cancelOrder(u.role, u.id, o.employeeId)) throw LocalRuleException("FORBIDDEN")
            if (o.status !in Perms.EDITABLE_ORDER_STATUSES) throw LocalRuleException("INVALID_STATUS_TRANSITION")
            db.orders().upsert(
                listOf(o.copy(status = "cancelled", cancelReason = reason?.trim()?.ifEmpty { null }, version = o.version + 1, updatedAt = Time.nowIso())),
            )
            enqueue("order.cancel", Payloads.orderCancel(orderId, o.version, reason), orderId)
        }
        onQueued()
    }

    fun linesOf(o: OrderEntity): List<OrderLine> = json.decodeLines(o.itemsJson)

    // ── payments ─────────────────────────────────────────────────────────────

    /** Remaining balance of an order's invoice, counting payments not yet synced. */
    suspend fun balanceOf(o: OrderEntity): Long {
        val invoiceId = o.invoiceId ?: return o.totalCentimes
        return o.totalCentimes - db.payments().paidForInvoice(invoiceId)
    }

    suspend fun recordPayment(orderId: String, amountCentimes: Long, method: String, note: String?): String {
        if (amountCentimes <= 0) throw LocalRuleException("VALIDATION")
        val id = newUuid()
        val now = Time.nowIso()
        db.withTransaction {
            val o = db.orders().get(orderId) ?: throw LocalRuleException("NOT_FOUND")
            if (!Perms.recordPayments(me.role)) throw LocalRuleException("FORBIDDEN")
            if (o.status !in Perms.PAYABLE_ORDER_STATUSES) throw LocalRuleException("ORDER_NOT_PAYABLE")
            val invoiceId = o.invoiceId ?: throw LocalRuleException("ORDER_NOT_PAYABLE")
            if (amountCentimes > balanceOf(o)) throw LocalRuleException("OVERPAYMENT")
            db.payments().upsert(listOf(PaymentEntity(id, invoiceId, amountCentimes, method, note?.trim(), me.id, now, now, localOnly = true)))
            enqueue("payment.create", Payloads.paymentCreate(id, invoiceId, amountCentimes, method, note), id, listOf(invoiceId))
        }
        onQueued()
        return id
    }

    // ── sync problems (the person decides; nothing is dropped silently) ──────

    /**
     * Sends a refused operation again under a new operation id (the server recorded the
     * refusal under the old one), together with the operations that were held back because
     * of it. Not offered for VERSION_CONFLICT: that edit was based on an old version.
     */
    suspend fun retry(seq: Long, confirmDuplicate: Boolean = false) {
        val now = Time.nowIso()
        db.withTransaction {
            val op = db.sync().get(seq) ?: return@withTransaction
            if (op.status != SyncEngine.STATUS_FAILED) return@withTransaction
            var payload = op.payload
            if (confirmDuplicate && op.opType == "market.create") {
                val o = json.parseToJsonElement(op.payload).jsonObject
                payload = JsonObject(o + ("confirmDuplicate" to kotlinx.serialization.json.JsonPrimitive(true))).toString()
            }
            db.sync().requeue(op.seq, newUuid(), payload, now)
            db.sync().dismissConflict(op.clientUuid, now)
            for (h in op.entityId?.let { heldBackChain(it, op.seq) }.orEmpty()) {
                db.sync().requeue(h.seq, h.clientUuid, h.payload, now) // never sent: same op id is fine
                db.sync().dismissConflict(h.clientUuid, now)
            }
        }
        onQueued()
    }

    /**
     * Operations held back (DEPENDS_ON_FAILED_OP) because of the record [rootId], directly or
     * through each other (a check-out held back by a check-in held back by a new market).
     */
    private suspend fun heldBackChain(rootId: String, afterSeq: Long): List<SyncOpEntity> {
        val held = db.sync().problems().filter { it.errorCode == SyncEngine.DEPENDS_ON_FAILED_OP }
        val out = LinkedHashMap<Long, SyncOpEntity>()
        val queue = ArrayDeque<Pair<String, Long>>()
        queue.add(rootId to afterSeq)
        while (queue.isNotEmpty()) {
            val (id, after) = queue.removeFirst()
            for (h in held) {
                if (h.seq <= after || out.containsKey(h.seq)) continue
                if (h.entityId == id || h.refs.split(',').contains(id)) {
                    out[h.seq] = h
                    h.entityId?.let { if (it != id) queue.add(it to h.seq) }
                }
            }
        }
        return out.values.sortedBy { it.seq }
    }

    /**
     * Removes a problem from the queue after the person confirmed it. The log row stays
     * (marked dismissed). A record that existed only on this device because of the
     * operation is removed from the lists too. Operations held back by it go with it.
     */
    suspend fun dismiss(seq: Long) {
        val now = Time.nowIso()
        db.withTransaction {
            val op = db.sync().get(seq) ?: return@withTransaction
            if (op.status != SyncEngine.STATUS_FAILED && op.status != SyncEngine.STATUS_CONFLICT) return@withTransaction
            val chain = listOf(op) + op.entityId?.let { heldBackChain(it, op.seq) }.orEmpty()
            for (o in chain) {
                db.sync().delete(o.seq)
                db.sync().dismissConflict(o.clientUuid, now)
                dropLocalOnly(o)
            }
        }
    }

    private suspend fun dropLocalOnly(op: SyncOpEntity) {
        val id = op.entityId ?: return
        when (op.opType) {
            "market.create" -> db.markets().get(id)?.takeIf { it.localOnly }?.let { db.markets().delete(listOf(id)) }
            "order.create" -> db.orders().get(id)?.takeIf { it.localOnly }?.let { db.orders().delete(listOf(id)) }
            "visit.checkin" -> db.visits().get(id)?.takeIf { it.localOnly }?.let { db.visits().delete(listOf(id)) }
            "market_note.create" -> db.notes().delete(listOf(id))
            "payment.create" -> db.payments().deleteLocalOnly(id)
        }
    }

    companion object {
        fun distanceMeters(lat1: Double, lng1: Double, lat2: Double, lng2: Double): Double {
            val r = 6_371_000.0
            val dLat = Math.toRadians(lat2 - lat1)
            val dLng = Math.toRadians(lng2 - lng1)
            val a = sin(dLat / 2) * sin(dLat / 2) +
                cos(Math.toRadians(lat1)) * cos(Math.toRadians(lat2)) * sin(dLng / 2) * sin(dLng / 2)
            return 2 * r * atan2(sqrt(a), sqrt(1 - a))
        }
    }
}
