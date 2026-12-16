package com.sgdl.app.core

import java.time.Instant
import java.time.OffsetDateTime
import java.time.ZoneId
import java.time.ZoneOffset
import java.time.format.DateTimeFormatter
import java.time.temporal.ChronoUnit
import java.util.Locale
import java.util.UUID

/** Timestamps are ISO-8601 UTC strings with milliseconds, the format the server sends. */
object Time {
    private val ISO_MILLIS: DateTimeFormatter =
        DateTimeFormatter.ofPattern("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.ROOT).withZone(ZoneOffset.UTC)
    private val DATE_TIME: DateTimeFormatter = DateTimeFormatter.ofPattern("dd/MM/yyyy HH:mm", Locale.ROOT)
    private val DATE: DateTimeFormatter = DateTimeFormatter.ofPattern("dd/MM/yyyy", Locale.ROOT)
    private val TIME: DateTimeFormatter = DateTimeFormatter.ofPattern("HH:mm", Locale.ROOT)

    fun nowIso(): String = ISO_MILLIS.format(Instant.now())

    fun iso(instant: Instant): String = ISO_MILLIS.format(instant)

    fun parse(iso: String?): Instant? {
        if (iso.isNullOrBlank()) return null
        return try {
            Instant.parse(iso)
        } catch (e: Exception) {
            try {
                OffsetDateTime.parse(iso).toInstant()
            } catch (e2: Exception) {
                null
            }
        }
    }

    private fun zoned(iso: String?) = parse(iso)?.atZone(ZoneId.systemDefault())

    /** 24-hour clock, digits in Latin script in every language (as on the web app). */
    fun dateTime(iso: String?): String = zoned(iso)?.format(DATE_TIME) ?: "—"

    fun date(iso: String?): String = zoned(iso)?.format(DATE) ?: "—"

    fun time(iso: String?): String = zoned(iso)?.format(TIME) ?: "—"

    fun isToday(iso: String?): Boolean {
        val z = zoned(iso) ?: return false
        return z.toLocalDate() == java.time.LocalDate.now(ZoneId.systemDefault())
    }

    /** Whole calendar days since [iso] in the device time zone (0 for today), or null. */
    fun daysSince(iso: String?): Long? {
        val z = zoned(iso) ?: return null
        val days = ChronoUnit.DAYS.between(z.toLocalDate(), java.time.LocalDate.now(ZoneId.systemDefault()))
        return if (days < 0) 0 else days
    }
}

fun newUuid(): String = UUID.randomUUID().toString()
