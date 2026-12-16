package com.sgdl.app.data.db

import com.sgdl.app.data.api.CategoryDto
import com.sgdl.app.data.api.InvoiceDto
import com.sgdl.app.data.api.MarketDto
import com.sgdl.app.data.api.MarketPriceDto
import com.sgdl.app.data.api.NoteDto
import com.sgdl.app.data.api.OrderDto
import com.sgdl.app.data.api.PaymentDto
import com.sgdl.app.data.api.ProductDto
import com.sgdl.app.data.api.VisitDto
import kotlinx.serialization.Serializable
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.json.Json

/** One line of an order, stored as JSON in [OrderEntity.itemsJson]. */
@Serializable
data class OrderLine(
    val productId: String,
    val productName: String,
    val qty: Long,
    val unitPriceCentimes: Long,
    val lineTotalCentimes: Long,
)

private val LINES = ListSerializer(OrderLine.serializer())

fun Json.encodeLines(lines: List<OrderLine>): String = encodeToString(LINES, lines)

fun Json.decodeLines(text: String): List<OrderLine> = try {
    decodeFromString(LINES, text)
} catch (_: Exception) {
    emptyList()
}

fun MarketDto.toEntity() = MarketEntity(
    id = id, name = name, phone = phone, ownerName = ownerName, address = address, wilaya = wilaya,
    municipality = municipality, lat = lat, lng = lng, responsibleEmployeeId = responsibleEmployeeId,
    createdById = createdById, isActive = isActive, updatedAt = updatedAt,
)

fun NoteDto.toEntity() = NoteEntity(
    id = id, marketId = marketId, content = content, authorId = authorId ?: author?.id,
    authorName = author?.displayName, createdAt = createdAt ?: updatedAt, updatedAt = updatedAt,
)

fun VisitDto.toEntity() = VisitEntity(
    id = id, marketId = marketId, marketName = market?.name, employeeId = employeeId,
    employeeName = employee?.displayName, status = status, checkInAt = checkInAt, checkOutAt = checkOutAt,
    result = result, notes = notes, updatedAt = updatedAt,
)

fun ProductDto.toEntity() = ProductEntity(
    id = id, name = name, brand = brand, categoryId = categoryId, categoryName = category?.name,
    sizeWeight = sizeWeight, basePriceCentimes = basePriceCentimes, isActive = isActive,
    qtyOnHand = stock?.qtyOnHand, lowStock = stock?.lowStock, updatedAt = updatedAt,
)

fun CategoryDto.toEntity() = CategoryEntity(id = id, name = name, updatedAt = updatedAt)

fun MarketPriceDto.toEntity() = MarketPriceEntity(
    id = id, marketId = marketId, productId = productId, priceCentimes = priceCentimes, updatedAt = updatedAt,
)

fun OrderDto.toEntity(json: Json) = OrderEntity(
    id = id, orderNumber = orderNumber, marketId = marketId, marketName = market?.name, employeeId = employeeId,
    employeeName = employee?.displayName, status = status, paymentMethod = paymentMethod,
    discountType = discountType, discountValue = discountValue, subtotalCentimes = subtotalCentimes,
    discountCentimes = discountCentimes, totalCentimes = totalCentimes, notes = notes,
    rejectionNote = rejectionNote, cancelReason = cancelReason, version = version, invoiceId = invoice?.id,
    invoiceNumber = invoice?.invoiceNumber, deliveredAt = deliveredAt, createdAt = createdAt, updatedAt = updatedAt,
    itemsJson = json.encodeLines(
        items.map { OrderLine(it.productId, it.product?.name ?: "", it.qty, it.unitPriceCentimes, it.lineTotalCentimes) },
    ),
)

fun InvoiceDto.toEntity() = InvoiceEntity(
    id = id, orderId = orderId, invoiceNumber = invoiceNumber, issuedAt = issuedAt,
    snapshotJson = snapshot?.toString(), updatedAt = updatedAt,
)

fun PaymentDto.toEntity() = PaymentEntity(
    id = id, invoiceId = invoiceId, amountCentimes = amountCentimes, method = method, note = note,
    userId = userId, paidAt = paidAt, updatedAt = updatedAt,
)
