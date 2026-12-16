package com.sgdl.app.ui.common

import android.content.Context
import androidx.compose.material3.MaterialTheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.stringResource
import com.sgdl.app.R
import com.sgdl.app.data.api.ApiException
import com.sgdl.app.data.api.NetworkException
import com.sgdl.app.data.repo.LocalRuleException
import com.sgdl.app.ui.theme.StatusColors

val ORDER_STATUSES = listOf("submitted", "approved", "prepared", "delivered", "rejected", "cancelled")
val ORDER_PAYMENT_METHODS = listOf("cash_on_delivery", "credit", "partial")
val PAYMENT_METHODS = listOf("cash", "credit_terms", "partial")
val DISCOUNT_TYPES = listOf("none", "fixed", "percent")
val VISIT_RESULTS = listOf("order_placed", "no_order", "market_closed", "owner_absent", "owner_refused", "other")

@Composable
fun orderStatusLabel(s: String): String = when (s) {
    "submitted" -> stringResource(R.string.status_submitted)
    "approved" -> stringResource(R.string.status_approved)
    "prepared" -> stringResource(R.string.status_prepared)
    "delivered" -> stringResource(R.string.status_delivered)
    "rejected" -> stringResource(R.string.status_rejected)
    "cancelled" -> stringResource(R.string.status_cancelled)
    else -> s
}

@Composable
fun orderStatusColor(s: String): Color = when (s) {
    "submitted" -> StatusColors.info
    "approved", "prepared" -> MaterialTheme.colorScheme.tertiary
    "delivered" -> StatusColors.success
    "rejected" -> MaterialTheme.colorScheme.error
    else -> MaterialTheme.colorScheme.outline
}

@Composable
fun orderPaymentLabel(s: String): String = when (s) {
    "cash_on_delivery" -> stringResource(R.string.order_payment_cod)
    "credit" -> stringResource(R.string.order_payment_credit)
    "partial" -> stringResource(R.string.order_payment_partial)
    else -> s
}

@Composable
fun paymentMethodLabel(s: String): String = when (s) {
    "cash" -> stringResource(R.string.payment_method_cash)
    "credit_terms" -> stringResource(R.string.payment_method_credit_terms)
    "partial" -> stringResource(R.string.payment_method_partial)
    else -> s
}

@Composable
fun discountTypeLabel(s: String): String = when (s) {
    "none" -> stringResource(R.string.discount_none)
    "fixed" -> stringResource(R.string.discount_fixed)
    "percent" -> stringResource(R.string.discount_percent)
    else -> s
}

@Composable
fun visitStatusLabel(s: String): String = when (s) {
    "open" -> stringResource(R.string.visit_status_open)
    "completed" -> stringResource(R.string.visit_status_completed)
    "cancelled" -> stringResource(R.string.visit_status_cancelled)
    "auto_closed" -> stringResource(R.string.visit_status_auto_closed)
    else -> s
}

@Composable
fun visitResultLabel(s: String?): String = when (s) {
    null, "" -> "—"
    "order_placed" -> stringResource(R.string.visit_result_order_placed)
    "no_order" -> stringResource(R.string.visit_result_no_order)
    "market_closed" -> stringResource(R.string.visit_result_market_closed)
    "owner_absent" -> stringResource(R.string.visit_result_owner_absent)
    "owner_refused" -> stringResource(R.string.visit_result_owner_refused)
    "other" -> stringResource(R.string.visit_result_other)
    else -> s
}

@Composable
fun roleLabel(s: String): String = when (s) {
    "ceo" -> stringResource(R.string.role_ceo)
    "superviser" -> stringResource(R.string.role_superviser)
    "stocker" -> stringResource(R.string.role_stocker)
    "employee" -> stringResource(R.string.role_employee)
    else -> s
}

@Composable
fun opTypeLabel(s: String): String = when (s) {
    "market.create" -> stringResource(R.string.op_market_create)
    "market.update" -> stringResource(R.string.op_market_update)
    "market_note.create" -> stringResource(R.string.op_note_create)
    "visit.checkin" -> stringResource(R.string.op_visit_checkin)
    "visit.checkout" -> stringResource(R.string.op_visit_checkout)
    "visit.cancel" -> stringResource(R.string.op_visit_cancel)
    "order.create" -> stringResource(R.string.op_order_create)
    "order.update" -> stringResource(R.string.op_order_update)
    "order.submit" -> stringResource(R.string.op_order_submit)
    "order.cancel" -> stringResource(R.string.op_order_cancel)
    "payment.create" -> stringResource(R.string.op_payment_create)
    else -> s
}

/** Server error codes (and the app's own) → a sentence in the person's language. */
object ErrorTexts {
    private val map = mapOf(
        "NETWORK" to R.string.err_network,
        "INVALID_CREDENTIALS" to R.string.err_invalid_credentials,
        "RATE_LIMITED" to R.string.err_rate_limited,
        "VERSION_CONFLICT" to R.string.err_version_conflict,
        "DUPLICATE_WARNING" to R.string.err_duplicate_warning,
        "OVERPAYMENT" to R.string.err_overpayment,
        "INVOICE_ALREADY_PAID" to R.string.err_overpayment,
        "ORDER_NOT_EDITABLE" to R.string.err_order_not_editable,
        "CANNOT_EDIT_ITEMS" to R.string.err_order_not_editable,
        "ORDER_NOT_PAYABLE" to R.string.err_order_not_payable,
        "INVALID_STATUS_TRANSITION" to R.string.err_invalid_transition,
        "VISIT_ALREADY_OPEN" to R.string.err_visit_already_open,
        "VISIT_NOT_OPEN" to R.string.err_visit_not_open,
        "NOT_FOUND" to R.string.err_not_found,
        "FORBIDDEN" to R.string.err_forbidden,
        "WEAK_PASSWORD" to R.string.err_weak_password,
        "PASSWORD_REUSED" to R.string.err_password_reused,
        "INVALID_CURRENT_PASSWORD" to R.string.err_invalid_current_password,
        "PRODUCT_INACTIVE" to R.string.err_product_inactive,
        "PRODUCT_NOT_FOUND" to R.string.err_product_inactive,
        "MARKET_ARCHIVED" to R.string.err_market_archived,
        "INTERNAL" to R.string.err_internal,
        "LOCATION_SESSION_MISMATCH" to R.string.err_location_session_mismatch,
        "LOCATION_THROTTLED" to R.string.err_location_throttled,
        "LOCATION_PERMISSION" to R.string.err_location_permission,
        "DISCOUNT_EXCEEDS_SUBTOTAL" to R.string.err_discount_exceeds_subtotal,
        "INVALID_DISCOUNT" to R.string.err_invalid_discount,
        "DISCOUNT_VALUE_REQUIRED" to R.string.err_invalid_discount,
        "AMOUNT_TOO_LARGE" to R.string.err_amount_too_large,
        "VALIDATION" to R.string.err_validation,
        "DEPENDS_ON_FAILED_OP" to R.string.err_depends_on_failed,
        "DEVICE_HAS_UNSYNCED_DATA" to R.string.err_device_has_unsynced,
        "LEGAL_VERSION_OUTDATED" to R.string.err_legal_outdated,
        "UNAUTHENTICATED" to R.string.err_session_expired,
        "TOKEN_REVOKED" to R.string.err_session_expired,
        "INVALID_REFRESH_TOKEN" to R.string.err_session_expired,
        "INSUFFICIENT_STOCK" to R.string.err_insufficient_stock,
    )

    fun resId(code: String?): Int? = code?.let { map[it] }

    fun message(context: Context, code: String?, fallback: String? = null): String =
        resId(code)?.let { context.getString(it) }
            ?: fallback?.takeIf { it.isNotBlank() }
            ?: context.getString(R.string.err_generic)

    fun of(context: Context, e: Throwable): String = when (e) {
        is ApiException -> message(context, if (e.code == "VALIDATION_ERROR" || e.code == "BAD_REQUEST") "VALIDATION" else e.code, e.message)
        is NetworkException -> context.getString(R.string.err_network)
        is LocalRuleException -> message(context, e.code)
        else -> context.getString(R.string.err_generic)
    }
}

@Composable
fun errorText(code: String?, fallback: String? = null): String {
    val id = ErrorTexts.resId(code)
    return when {
        id != null -> stringResource(id)
        !fallback.isNullOrBlank() -> fallback
        else -> stringResource(R.string.err_generic)
    }
}
