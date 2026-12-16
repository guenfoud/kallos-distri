package com.sgdl.app.data.db

import androidx.room.ColumnInfo
import androidx.room.Entity
import androidx.room.Index
import androidx.room.PrimaryKey

/*
 * Mirror tables: what the account may read, pulled from /sync/pull. `localOnly` marks a
 * row created on this device that the server has not confirmed yet. Money is in centimes.
 */

@Entity(tableName = "markets")
data class MarketEntity(
    @PrimaryKey val id: String,
    val name: String,
    val phone: String?,
    val ownerName: String?,
    val address: String?,
    val wilaya: String?,
    val municipality: String?,
    val lat: Double?,
    val lng: Double?,
    val responsibleEmployeeId: String?,
    val createdById: String?,
    val isActive: Boolean,
    val updatedAt: String,
    val localOnly: Boolean = false,
)

@Entity(tableName = "market_notes", indices = [Index("marketId")])
data class NoteEntity(
    @PrimaryKey val id: String,
    val marketId: String,
    val content: String,
    val authorId: String?,
    val authorName: String?,
    val createdAt: String,
    val updatedAt: String,
    val localOnly: Boolean = false,
)

@Entity(tableName = "visits", indices = [Index("marketId"), Index("employeeId"), Index("status")])
data class VisitEntity(
    @PrimaryKey val id: String,
    val marketId: String,
    val marketName: String?,
    val employeeId: String,
    val employeeName: String?,
    val status: String,
    val checkInAt: String,
    val checkOutAt: String?,
    val result: String?,
    val notes: String?,
    val updatedAt: String,
    val localOnly: Boolean = false,
)

@Entity(tableName = "products")
data class ProductEntity(
    @PrimaryKey val id: String,
    val name: String,
    val brand: String?,
    val categoryId: String?,
    val categoryName: String?,
    val sizeWeight: String?,
    val basePriceCentimes: Long,
    val isActive: Boolean,
    /** Null when the role may not see stock (employees, supervisers). */
    val qtyOnHand: Int?,
    val lowStock: Boolean?,
    val updatedAt: String,
)

@Entity(tableName = "categories")
data class CategoryEntity(
    @PrimaryKey val id: String,
    val name: String,
    val updatedAt: String,
)

@Entity(tableName = "market_prices", indices = [Index(value = ["marketId", "productId"])])
data class MarketPriceEntity(
    @PrimaryKey val id: String,
    val marketId: String,
    val productId: String,
    val priceCentimes: Long,
    val updatedAt: String,
)

@Entity(tableName = "orders", indices = [Index("marketId"), Index("status"), Index("employeeId")])
data class OrderEntity(
    @PrimaryKey val id: String,
    /** Null until the server assigns ORD-YYYYMM-NNNNN. */
    val orderNumber: String?,
    val marketId: String,
    val marketName: String?,
    val employeeId: String,
    val employeeName: String?,
    val status: String,
    val paymentMethod: String,
    val discountType: String,
    val discountValue: Long,
    val subtotalCentimes: Long,
    val discountCentimes: Long,
    val totalCentimes: Long,
    val notes: String?,
    val rejectionNote: String?,
    val cancelReason: String?,
    /** Server version; offline edits bump it locally so the next queued edit expects the right one. */
    val version: Int,
    val invoiceId: String?,
    val invoiceNumber: String?,
    val deliveredAt: String?,
    val createdAt: String,
    val updatedAt: String,
    /** JSON array of [OrderLine]. */
    val itemsJson: String,
    val localOnly: Boolean = false,
)

@Entity(tableName = "invoices", indices = [Index(value = ["orderId"], unique = true)])
data class InvoiceEntity(
    @PrimaryKey val id: String,
    val orderId: String,
    val invoiceNumber: String,
    val issuedAt: String,
    val snapshotJson: String?,
    val updatedAt: String,
)

@Entity(tableName = "payments", indices = [Index("invoiceId")])
data class PaymentEntity(
    @PrimaryKey val id: String,
    val invoiceId: String,
    val amountCentimes: Long,
    val method: String,
    val note: String?,
    val userId: String,
    val paidAt: String,
    val updatedAt: String,
    val localOnly: Boolean = false,
)

/**
 * Outgoing operations, sent in order to /sync/push. client_uuid is the idempotency key
 * (clientOpId). status: pending | syncing | failed | conflict.
 */
@Entity(
    tableName = "sync_queue",
    indices = [Index(value = ["client_uuid"], unique = true), Index("status"), Index("entity_id")],
)
data class SyncOpEntity(
    @PrimaryKey(autoGenerate = true) val seq: Long = 0,
    @ColumnInfo(name = "client_uuid") val clientUuid: String,
    @ColumnInfo(name = "op_type") val opType: String,
    /** JSON object sent as the operation payload. */
    val payload: String,
    val status: String,
    /** Id of the record the operation creates or changes. */
    @ColumnInfo(name = "entity_id") val entityId: String?,
    /** Comma-separated ids of other records the operation needs (e.g. the market of an order). */
    val refs: String = "",
    val attempts: Int = 0,
    @ColumnInfo(name = "error_code") val errorCode: String? = null,
    @ColumnInfo(name = "error_message") val errorMessage: String? = null,
    @ColumnInfo(name = "error_details") val errorDetails: String? = null,
    @ColumnInfo(name = "created_at") val createdAt: String,
    @ColumnInfo(name = "updated_at") val updatedAt: String,
)

@Entity(tableName = "sync_meta")
data class SyncMetaEntity(
    @PrimaryKey val key: String,
    val value: String,
)

/**
 * Permanent on-device log of operations the server refused or that conflicted. Rows are
 * never deleted: dismissing a problem only sets `dismissed`, so nothing (and above all no
 * financial operation) disappears without a trace.
 */
@Entity(tableName = "conflicts", indices = [Index("client_uuid")])
data class ConflictEntity(
    @PrimaryKey(autoGenerate = true) val id: Long = 0,
    @ColumnInfo(name = "client_uuid") val clientUuid: String,
    @ColumnInfo(name = "op_type") val opType: String,
    val payload: String,
    @ColumnInfo(name = "error_code") val errorCode: String,
    val message: String?,
    val details: String?,
    @ColumnInfo(name = "created_at") val createdAt: String,
    val dismissed: Boolean = false,
    @ColumnInfo(name = "dismissed_at") val dismissedAt: String? = null,
)
