package com.sgdl.app.data.repo

import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class PayloadsTest {
    private val draft = OrderDraft(
        marketId = "m1",
        paymentMethod = "credit",
        discountType = "percent",
        discountValue = 1250,
        lines = listOf(DraftLine("p1", "Shampoo", 3, 2500), DraftLine("p2", "Soap", 1, 800)),
        notes = null,
    )

    @Test
    fun orderUpdateAlwaysCarriesExpectedVersion() {
        val p = Payloads.orderUpdate("o1", 4, draft)
        assertEquals(4, p.getValue("expectedVersion").jsonPrimitive.int)
        assertEquals("o1", p.getValue("id").jsonPrimitive.content)
        assertEquals("", p.getValue("notes").jsonPrimitive.content) // clears notes instead of leaving them
    }

    @Test(expected = IllegalArgumentException::class)
    fun orderUpdateWithoutAVersionIsAProgrammingError() {
        Payloads.orderUpdate("o1", 0, draft)
    }

    @Test
    fun orderSubmitAndCancelCarryExpectedVersion() {
        assertEquals(2, Payloads.orderSubmit("o1", 2).getValue("expectedVersion").jsonPrimitive.int)
        assertEquals(7, Payloads.orderCancel("o1", 7, " ").getValue("expectedVersion").jsonPrimitive.int)
        assertFalse(Payloads.orderCancel("o1", 7, " ").containsKey("reason"))
    }

    @Test
    fun orderCreateSendsNoPricesAndNoVersion() {
        val p = Payloads.orderCreate("o1", draft)
        assertEquals("o1", p.getValue("clientUuid").jsonPrimitive.content)
        assertFalse(p.containsKey("expectedVersion"))
        val items = p.getValue("items").jsonArray.map { it.jsonObject }
        assertEquals(listOf(setOf("productId", "qty"), setOf("productId", "qty")), items.map { it.keys })
        assertFalse(p.containsKey("notes"))
    }

    @Test
    fun marketCoordinatesTravelAsAPairOnly() {
        val base = MarketInput("Shop", null, null, null, null, null, 36.7, null, null)
        val onlyLat = Payloads.marketCreate("m1", base, confirmDuplicate = false)
        assertFalse(onlyLat.containsKey("lat"))
        assertFalse(onlyLat.containsKey("lng"))
        assertFalse(onlyLat.containsKey("confirmDuplicate"))
        val both = Payloads.marketCreate("m1", base.copy(lng = 3.05), confirmDuplicate = true)
        assertTrue(both.containsKey("lat") && both.containsKey("lng"))
        assertEquals("true", both.getValue("confirmDuplicate").jsonPrimitive.content)
        assertEquals("m1", both.getValue("clientUuid").jsonPrimitive.content)
    }

    @Test
    fun blankOptionalTextIsLeftOut() {
        val p = Payloads.marketCreate("m1", MarketInput(" Shop ", "  ", "", null, null, null, null, null, null), false)
        assertEquals("Shop", p.getValue("name").jsonPrimitive.content)
        assertFalse(p.containsKey("ownerName"))
        assertFalse(p.containsKey("phone"))
    }

    @Test(expected = IllegalArgumentException::class)
    fun paymentAmountMustBePositive() {
        Payloads.paymentCreate("pay1", "inv1", 0, "cash", null)
    }

    @Test
    fun paymentKeepsItsClientId() {
        val p = Payloads.paymentCreate("pay1", "inv1", 125050, "cash", "first part")
        assertEquals("pay1", p.getValue("clientUuid").jsonPrimitive.content)
        assertEquals("125050", p.getValue("amountCentimes").jsonPrimitive.content)
    }
}
