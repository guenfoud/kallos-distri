package com.sgdl.app.core

/**
 * Money math, identical to server/src/lib/money.ts and web/src/lib/money.ts and checked
 * against shared/money-vectors.json by MoneyMathTest.
 *
 * Money is an integer number of centimes (Long). Percent discounts are basis points
 * (1250 = 12.50 %), rounded half-up. The server always recomputes totals: values shown
 * before a sync are previews.
 */
object MoneyMath {
    const val MAX_PERCENT_BP = 10_000L

    /** Same upper bound as JavaScript's Number.MAX_SAFE_INTEGER used by the server and web. */
    const val MAX_SAFE_CENTIMES = 9_007_199_254_740_991L

    class MoneyException(val code: String) : IllegalArgumentException(code)

    data class Line(val qty: Long, val unitPriceCentimes: Long)

    data class Totals(val subtotalCentimes: Long, val discountCentimes: Long, val totalCentimes: Long)

    fun discountCentimes(subtotal: Long, type: String, value: Long): Long {
        if (type == "none") return 0
        if (value < 0) throw MoneyException("INVALID_DISCOUNT")
        return when (type) {
            "fixed" -> {
                if (value > subtotal) throw MoneyException("DISCOUNT_EXCEEDS_SUBTOTAL")
                value
            }
            "percent" -> {
                if (value > MAX_PERCENT_BP) throw MoneyException("INVALID_DISCOUNT")
                try {
                    Math.floorDiv(Math.addExact(Math.multiplyExact(subtotal, value), 5_000L), 10_000L)
                } catch (e: ArithmeticException) {
                    throw MoneyException("AMOUNT_TOO_LARGE")
                }
            }
            else -> throw MoneyException("INVALID_DISCOUNT")
        }
    }

    fun orderTotals(lines: List<Line>, type: String, value: Long): Totals {
        var subtotal = 0L
        try {
            for (l in lines) subtotal = Math.addExact(subtotal, Math.multiplyExact(l.qty, l.unitPriceCentimes))
        } catch (e: ArithmeticException) {
            throw MoneyException("AMOUNT_TOO_LARGE")
        }
        if (subtotal > MAX_SAFE_CENTIMES) throw MoneyException("AMOUNT_TOO_LARGE")
        val discount = discountCentimes(subtotal, type, value)
        return Totals(subtotal, discount, subtotal - discount)
    }

    /** 125050 → "1,250.50 DA" (same text in every language; show it left-to-right). */
    fun formatDZD(centimes: Long): String {
        val negative = centimes < 0
        val abs = if (negative) -centimes else centimes
        val units = groupThousands((abs / 100).toString())
        val cents = (abs % 100).toString().padStart(2, '0')
        return "${if (negative) "-" else ""}$units.$cents DA"
    }

    private fun groupThousands(digits: String): String {
        val out = StringBuilder()
        digits.forEachIndexed { i, c ->
            if (i > 0 && (digits.length - i) % 3 == 0) out.append(',')
            out.append(c)
        }
        return out.toString()
    }

    /** Centimes → editable text without separators: 125050 → "1250.50". */
    fun centimesToInput(centimes: Long?): String {
        if (centimes == null) return ""
        val abs = if (centimes < 0) -centimes else centimes
        return "${if (centimes < 0) "-" else ""}${abs / 100}.${(abs % 100).toString().padStart(2, '0')}"
    }

    private val SPACES = Regex("[\\s  ]")
    private val DA_SUFFIX = Regex("DA$", RegexOption.IGNORE_CASE)
    private val COMMA_THOUSANDS = Regex("^\\d{1,3}(,\\d{3})+$")
    private val AMOUNT = Regex("^(\\d{1,12})(?:\\.(\\d{0,2}))?$")
    private val PERCENT_NOISE = Regex("[\\s  %٪]")
    private val PERCENT = Regex("^(\\d{1,3})(?:\\.(\\d{0,2}))?$")

    /**
     * Parses a DA amount typed by a person into centimes without floating point:
     * "1250", "1250.5", "1 250,50", "1,250.50" → 125050. Returns null when invalid.
     */
    fun parseDA(input: String): Long? {
        var s = input.trim().replace(SPACES, "").replace(DA_SUFFIX, "")
        if (s.isEmpty()) return null
        s = when {
            s.contains('.') && s.contains(',') -> s.replace(",", "")
            COMMA_THOUSANDS.matches(s) -> s.replace(",", "")
            else -> s.replaceFirst(',', '.')
        }
        val m = AMOUNT.matchEntire(s) ?: return null
        val value = m.groupValues[1].toLong() * 100 + m.groupValues[2].padEnd(2, '0').toLong()
        return if (value <= MAX_SAFE_CENTIMES) value else null
    }

    /** "12.5" → 1250 basis points; null when invalid or above 100 %. */
    fun parsePercentBp(input: String): Long? {
        val s = input.replace(PERCENT_NOISE, "").replaceFirst(',', '.')
        val m = PERCENT.matchEntire(s) ?: return null
        val bp = m.groupValues[1].toLong() * 100 + m.groupValues[2].padEnd(2, '0').toLong()
        return if (bp <= MAX_PERCENT_BP) bp else null
    }

    /** 1250 → "12.50 %" */
    fun formatPercentBp(bp: Long): String = "${bp / 100}.${(bp % 100).toString().padStart(2, '0')} %"
}
