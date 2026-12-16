package com.sgdl.app.core

/**
 * Mirror of server/src/lib/permissions.ts, used ONLY to hide what a role cannot use.
 * Every permission is enforced by the server; hiding a button here is cosmetic.
 */
object Perms {
    const val CEO = "ceo"
    const val SUPERVISER = "superviser"
    const val STOCKER = "stocker"
    const val EMPLOYEE = "employee"

    fun createOrders(role: String) = role == CEO || role == EMPLOYEE
    fun createMarkets(role: String) = role == CEO || role == SUPERVISER || role == EMPLOYEE
    fun writeNotes(role: String) = role == CEO || role == SUPERVISER || role == EMPLOYEE
    fun checkIn(role: String) = role == EMPLOYEE
    fun readVisits(role: String) = role == CEO || role == SUPERVISER || role == EMPLOYEE
    fun recordPayments(role: String) = role == CEO || role == EMPLOYEE
    fun readPayments(role: String) = role == CEO || role == EMPLOYEE
    fun readDebts(role: String) = role == CEO || role == EMPLOYEE
    fun readInventory(role: String) = role == CEO || role == STOCKER
    fun readStock(role: String) = role == CEO || role == STOCKER
    fun shareLocation(role: String) = role == EMPLOYEE

    /** Items, discount and terms: the owner employee or the CEO (orders.editAnyItems). */
    fun editOrder(role: String, userId: String, orderEmployeeId: String) =
        role == CEO || (role == EMPLOYEE && userId == orderEmployeeId)

    fun cancelOrder(role: String, userId: String, orderEmployeeId: String) = editOrder(role, userId, orderEmployeeId)

    fun resubmitOrder(role: String, userId: String, orderEmployeeId: String) = editOrder(role, userId, orderEmployeeId)

    val EDITABLE_ORDER_STATUSES = setOf("submitted", "rejected")
    val PAYABLE_ORDER_STATUSES = setOf("approved", "prepared", "delivered")
}
