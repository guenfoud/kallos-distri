package com.sgdl.app.core

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.long
import kotlinx.serialization.json.longOrNull
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test

/** Same vectors as the server and web tests: shared/money-vectors.json (on the test classpath). */
class MoneyMathTest {
    private val vectors: JsonObject by lazy {
        val stream = javaClass.classLoader!!.getResourceAsStream("money-vectors.json")
            ?: error("money-vectors.json is not on the test classpath (sourceSets.test.resources → ../shared)")
        Json.parseToJsonElement(stream.bufferedReader().use { it.readText() }).jsonObject
    }

    private fun JsonObject.long(key: String) = getValue(key).jsonPrimitive.long
    private fun JsonObject.str(key: String) = getValue(key).jsonPrimitive.content

    @Test
    fun discountVectors() {
        val list = vectors.getValue("discount").jsonArray
        assertTrue(list.isNotEmpty())
        for (v in list) {
            val o = v.jsonObject
            assertEquals(o.toString(), o.long("expected"), MoneyMath.discountCentimes(o.long("subtotal"), o.str("type"), o.long("value")))
        }
    }

    @Test
    fun discountErrorVectors() {
        for (v in vectors.getValue("discountErrors").jsonArray) {
            val o = v.jsonObject
            val value = o.getValue("value").jsonPrimitive.longOrNull
            if (value == null) {
                // A fractional discount cannot reach MoneyMath at all: values are Long, and the
                // inputs (parseDA / parsePercentBp) only produce whole centimes / basis points.
                assertEquals(o.toString(), "INVALID_DISCOUNT", o.str("code"))
                continue
            }
            try {
                MoneyMath.discountCentimes(o.long("subtotal"), o.str("type"), value)
                fail("expected ${o.str("code")} for $o")
            } catch (e: MoneyMath.MoneyException) {
                assertEquals(o.toString(), o.str("code"), e.code)
            }
        }
    }

    @Test
    fun orderVectors() {
        for (v in vectors.getValue("orders").jsonArray) {
            val o = v.jsonObject
            val lines = o.getValue("lines").jsonArray.map {
                val l = it.jsonObject
                MoneyMath.Line(l.long("qty"), l.long("unitPriceCentimes"))
            }
            val t = MoneyMath.orderTotals(lines, o.str("type"), o.long("value"))
            assertEquals(o.toString(), o.long("subtotal"), t.subtotalCentimes)
            assertEquals(o.toString(), o.long("discount"), t.discountCentimes)
            assertEquals(o.toString(), o.long("total"), t.totalCentimes)
        }
    }

    @Test
    fun formatVectors() {
        for (v in vectors.getValue("format").jsonArray) {
            val o = v.jsonObject
            assertEquals(o.str("text"), MoneyMath.formatDZD(o.long("centimes")))
        }
    }

    @Test
    fun overflowIsRefusedNotWrapped() {
        try {
            MoneyMath.orderTotals(listOf(MoneyMath.Line(Long.MAX_VALUE / 2, 3)), "none", 0)
            fail("expected AMOUNT_TOO_LARGE")
        } catch (e: MoneyMath.MoneyException) {
            assertEquals("AMOUNT_TOO_LARGE", e.code)
        }
    }

    @Test
    fun parsesAmountsTypedByPeople() {
        assertEquals(125050L, MoneyMath.parseDA("1250.50"))
        assertEquals(125050L, MoneyMath.parseDA("1250,50"))
        assertEquals(125050L, MoneyMath.parseDA("1 250,50"))
        assertEquals(125050L, MoneyMath.parseDA("1,250.50"))
        assertEquals(125050L, MoneyMath.parseDA("1 250.50 DA"))
        assertEquals(125000L, MoneyMath.parseDA("1,250"))
        assertEquals(125050L, MoneyMath.parseDA("1250.5"))
        assertEquals(1200L, MoneyMath.parseDA("12"))
        assertNull(MoneyMath.parseDA(""))
        assertNull(MoneyMath.parseDA("abc"))
        assertNull(MoneyMath.parseDA("-5"))
        assertNull(MoneyMath.parseDA("1.234"))
    }

    @Test
    fun parsesPercentages() {
        assertEquals(1250L, MoneyMath.parsePercentBp("12.5"))
        assertEquals(1250L, MoneyMath.parsePercentBp("12,50 %"))
        assertEquals(10000L, MoneyMath.parsePercentBp("100"))
        assertNull(MoneyMath.parsePercentBp("100.01"))
        assertNull(MoneyMath.parsePercentBp("x"))
        assertEquals("12.50 %", MoneyMath.formatPercentBp(1250))
    }

    @Test
    fun inputRoundTrip() {
        assertEquals("1250.50", MoneyMath.centimesToInput(125050))
        assertEquals(125050L, MoneyMath.parseDA(MoneyMath.centimesToInput(125050)))
    }
}
