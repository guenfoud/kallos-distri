package com.sgdl.app.data.api

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject

// ── auth & legal ─────────────────────────────────────────────────────────────

@Serializable
data class UserDto(
    val id: String,
    val username: String = "",
    val displayName: String = "",
    val role: String,
    val phone: String? = null,
)

@Serializable
data class PreferencesDto(val language: String = "fr", val theme: String = "system")

@Serializable
data class LegalStatusDto(
    val accepted: Boolean = false,
    val termsAccepted: Boolean = false,
    val privacyAccepted: Boolean = false,
    val termsVersion: String = "",
    val privacyVersion: String = "",
)

/** Login, refresh and change-password return tokens; /auth/me returns the same without them. */
@Serializable
data class SessionDto(
    val accessToken: String? = null,
    val refreshToken: String? = null,
    val expiresIn: Long? = null,
    val user: UserDto,
    val preferences: PreferencesDto = PreferencesDto(),
    val mustChangePassword: Boolean = false,
    val legal: LegalStatusDto = LegalStatusDto(),
)

@Serializable
data class LoginRequest(val login: String, val password: String)

@Serializable
data class RefreshRequest(val refreshToken: String)

@Serializable
data class LogoutRequest(val refreshToken: String? = null)

@Serializable
data class ChangePasswordRequest(val currentPassword: String, val newPassword: String)

@Serializable
data class LegalDocDto(
    val document: String,
    val version: String,
    val language: String = "",
    val title: String = "",
    val content: String = "",
)

@Serializable
data class LegalAcceptRequest(val document: String, val version: String)

@Serializable
data class SettingsPatch(val language: String)

// ── sync ─────────────────────────────────────────────────────────────────────

@Serializable
data class PushOp(val clientOpId: String, val type: String, val payload: JsonElement, val clientTs: String? = null)

@Serializable
data class PushRequest(val ops: List<PushOp>)

@Serializable
data class OpError(
    val code: String,
    val message: String = "",
    val details: JsonElement? = null,
    val retryable: Boolean = false,
)

@Serializable
data class OpResult(val clientOpId: String, val status: String, val serverId: String? = null, val error: OpError? = null)

@Serializable
data class PushResponse(val results: List<OpResult> = emptyList(), val serverTime: String = "")

@Serializable
data class EntityPage(val rows: List<JsonObject> = emptyList(), val hasMore: Boolean = false)

@Serializable
data class PullResponse(
    val serverTime: String,
    val entities: Map<String, EntityPage> = emptyMap(),
    val hasMore: Boolean = false,
    val cursors: String? = null,
)

// ── mirrored rows (pull, or GET by id) ───────────────────────────────────────

@Serializable
data class UserSummaryDto(val id: String, val displayName: String = "", val username: String = "", val role: String = "")

@Serializable
data class RefDto(val id: String, val name: String = "")

@Serializable
data class MarketDto(
    val id: String,
    val name: String = "",
    val phone: String? = null,
    val ownerName: String? = null,
    val address: String? = null,
    val wilaya: String? = null,
    val municipality: String? = null,
    val lat: Double? = null,
    val lng: Double? = null,
    val responsibleEmployeeId: String? = null,
    val createdById: String? = null,
    val isActive: Boolean = true,
    val updatedAt: String,
    val deleted: Boolean = false,
)

@Serializable
data class NoteDto(
    val id: String,
    val marketId: String,
    val content: String = "",
    val authorId: String? = null,
    val author: UserSummaryDto? = null,
    val createdAt: String? = null,
    val updatedAt: String,
    val deleted: Boolean = false,
)

@Serializable
data class VisitDto(
    val id: String,
    val marketId: String,
    val employeeId: String,
    val status: String,
    val checkInAt: String,
    val checkOutAt: String? = null,
    val result: String? = null,
    val notes: String? = null,
    val cancelReason: String? = null,
    val market: RefDto? = null,
    val employee: UserSummaryDto? = null,
    val updatedAt: String,
)

@Serializable
data class StockDto(val qtyOnHand: Int = 0, val lowStock: Boolean = false)

@Serializable
data class ProductDto(
    val id: String,
    val name: String,
    val brand: String? = null,
    val categoryId: String? = null,
    val category: RefDto? = null,
    val sizeWeight: String? = null,
    val imagePath: String? = null,
    val basePriceCentimes: Long,
    val isActive: Boolean = true,
    /** Present only for roles allowed to see stock (CEO, stocker). */
    val stock: StockDto? = null,
    val updatedAt: String,
)

@Serializable
data class CategoryDto(val id: String, val name: String, val updatedAt: String)

@Serializable
data class MarketPriceDto(val id: String, val marketId: String, val productId: String, val priceCentimes: Long, val updatedAt: String)

@Serializable
data class OrderItemDto(
    val productId: String,
    val qty: Long,
    val unitPriceCentimes: Long,
    val lineTotalCentimes: Long,
    val product: RefDto? = null,
)

@Serializable
data class InvoiceRefDto(val id: String, val invoiceNumber: String = "")

@Serializable
data class OrderDto(
    val id: String,
    val orderNumber: String,
    val marketId: String,
    val employeeId: String,
    val status: String,
    val paymentMethod: String,
    val discountType: String = "none",
    val discountValue: Long = 0,
    val subtotalCentimes: Long,
    val discountCentimes: Long,
    val totalCentimes: Long,
    val notes: String? = null,
    val rejectionNote: String? = null,
    val cancelReason: String? = null,
    val deliveredAt: String? = null,
    val version: Int,
    val createdAt: String,
    val updatedAt: String,
    val items: List<OrderItemDto> = emptyList(),
    val market: RefDto? = null,
    val employee: UserSummaryDto? = null,
    val invoice: InvoiceRefDto? = null,
)

@Serializable
data class InvoiceDto(
    val id: String,
    val orderId: String,
    val invoiceNumber: String,
    val issuedAt: String,
    val snapshot: JsonObject? = null,
    val updatedAt: String,
)

@Serializable
data class PaymentDto(
    val id: String,
    val invoiceId: String,
    val amountCentimes: Long,
    val method: String,
    val note: String? = null,
    val userId: String,
    val paidAt: String,
    val updatedAt: String,
)

// ── online-only screens (cached for offline reading) ─────────────────────────

@Serializable
data class DebtRowDto(
    val marketId: String,
    val marketName: String,
    val invoiceCount: Int,
    val totalCentimes: Long,
    val paidCentimes: Long,
    val balanceCentimes: Long,
    val oldestDeliveredAt: String? = null,
)

@Serializable
data class DebtListDto(val items: List<DebtRowDto> = emptyList(), val totalBalanceCentimes: Long = 0)

@Serializable
data class InventoryRowDto(
    val productId: String,
    val name: String,
    val brand: String? = null,
    val category: RefDto? = null,
    val qtyOnHand: Int,
    val lowStockThreshold: Int? = null,
    val lowStock: Boolean = false,
    val nearestExpiry: String? = null,
)

@Serializable
data class InventoryListDto(val items: List<InventoryRowDto> = emptyList())

// ── live location ────────────────────────────────────────────────────────────

@Serializable
data class LocationStartRequest(val lat: Double? = null, val lng: Double? = null, val accuracy: Double? = null)

@Serializable
data class LocationStartResponse(val sessionId: String)

@Serializable
data class LocationUpdateRequest(
    val sessionId: String,
    val lat: Double? = null,
    val lng: Double? = null,
    val accuracy: Double? = null,
    val status: String,
)

@Serializable
data class LocationStopRequest(val sessionId: String? = null)
