package com.sgdl.app.data.repo

import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonObjectBuilder
import kotlinx.serialization.json.addJsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonArray

data class MarketInput(
    val name: String,
    val ownerName: String?,
    val phone: String?,
    val address: String?,
    val wilaya: String?,
    val municipality: String?,
    val lat: Double?,
    val lng: Double?,
    val responsibleEmployeeId: String?,
)

data class DraftLine(val productId: String, val productName: String, val qty: Long, val unitPriceCentimes: Long)

data class OrderDraft(
    val marketId: String,
    val paymentMethod: String,
    val discountType: String,
    /** fixed: centimes · percent: basis points · none: 0 */
    val discountValue: Long,
    val lines: List<DraftLine>,
    val notes: String?,
)

private fun JsonObjectBuilder.putOpt(key: String, value: String?) {
    val v = value?.trim()
    if (!v.isNullOrEmpty()) put(key, v)
}

/**
 * Operation payloads, exactly as /sync/push hands them to the REST service functions.
 * Records created offline carry their own id as clientUuid; the server keeps it as id.
 */
object Payloads {
    fun marketCreate(id: String, m: MarketInput, confirmDuplicate: Boolean): JsonObject = buildJsonObject {
        put("clientUuid", id)
        put("name", m.name.trim())
        putOpt("ownerName", m.ownerName)
        putOpt("phone", m.phone)
        putOpt("address", m.address)
        putOpt("wilaya", m.wilaya)
        putOpt("municipality", m.municipality)
        if (m.lat != null && m.lng != null) { // the server requires both or neither
            put("lat", m.lat)
            put("lng", m.lng)
        }
        m.responsibleEmployeeId?.let { put("responsibleEmployeeId", it) }
        if (confirmDuplicate) put("confirmDuplicate", true)
    }

    fun noteCreate(id: String, marketId: String, content: String): JsonObject = buildJsonObject {
        put("marketId", marketId)
        put("content", content.trim())
        put("clientUuid", id)
    }

    fun visitCheckin(id: String, marketId: String, lat: Double?, lng: Double?): JsonObject = buildJsonObject {
        put("marketId", marketId)
        put("clientUuid", id)
        if (lat != null && lng != null) {
            put("lat", lat)
            put("lng", lng)
        }
    }

    fun visitCheckout(id: String, result: String?, notes: String?): JsonObject = buildJsonObject {
        put("id", id)
        putOpt("result", result)
        putOpt("notes", notes)
    }

    fun visitCancel(id: String, reason: String): JsonObject = buildJsonObject {
        put("id", id)
        put("reason", reason.trim())
    }

    private fun JsonObjectBuilder.orderTerms(d: OrderDraft) {
        put("paymentMethod", d.paymentMethod)
        put("discountType", d.discountType)
        put("discountValue", if (d.discountType == "none") 0L else d.discountValue)
        // Prices are resolved by the server (market price, else base price); lines already on
        // an order keep their snapshotted price.
        putJsonArray("items") {
            for (l in d.lines) {
                addJsonObject {
                    put("productId", l.productId)
                    put("qty", l.qty)
                }
            }
        }
    }

    fun orderCreate(id: String, d: OrderDraft): JsonObject = buildJsonObject {
        put("clientUuid", id)
        put("marketId", d.marketId)
        orderTerms(d)
        putOpt("notes", d.notes)
    }

    /** ALWAYS carries the version the edit was based on: a stale edit gets 409, never overwrites. */
    fun orderUpdate(id: String, expectedVersion: Int, d: OrderDraft): JsonObject {
        require(expectedVersion >= 1) { "expectedVersion is required for order.update" }
        return buildJsonObject {
            put("id", id)
            put("expectedVersion", expectedVersion)
            orderTerms(d)
            put("notes", d.notes?.trim().orEmpty()) // "" clears the notes
        }
    }

    fun orderSubmit(id: String, expectedVersion: Int): JsonObject = buildJsonObject {
        put("id", id)
        put("expectedVersion", expectedVersion)
    }

    fun orderCancel(id: String, expectedVersion: Int, reason: String?): JsonObject = buildJsonObject {
        put("id", id)
        put("expectedVersion", expectedVersion)
        putOpt("reason", reason)
    }

    fun paymentCreate(id: String, invoiceId: String, amountCentimes: Long, method: String, note: String?): JsonObject {
        require(amountCentimes > 0) { "amount must be positive" }
        return buildJsonObject {
            put("invoiceId", invoiceId)
            put("amountCentimes", amountCentimes)
            put("method", method)
            putOpt("note", note)
            put("clientUuid", id)
        }
    }
}
