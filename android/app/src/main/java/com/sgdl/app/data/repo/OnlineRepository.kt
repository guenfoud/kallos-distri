package com.sgdl.app.data.repo

import com.sgdl.app.core.Time
import com.sgdl.app.data.api.ApiClient
import com.sgdl.app.data.api.DebtListDto
import com.sgdl.app.data.api.InventoryListDto
import com.sgdl.app.data.api.LegalDocDto
import com.sgdl.app.data.api.apiCall
import com.sgdl.app.data.db.AppDatabase
import com.sgdl.app.data.db.SyncMetaEntity
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.KSerializer
import kotlinx.serialization.Serializable

/** A screen's data and when it was fetched; [fresh] is false when shown from the offline copy. */
data class Cached<T>(val value: T, val fetchedAt: String, val fresh: Boolean)

@Serializable
private data class CacheEntry(val fetchedAt: String, val body: String)

/**
 * Screens computed by the server (debts, stock, legal texts): fetched when online, the
 * last answer kept on the device for reading offline.
 */
class OnlineRepository(private val client: ApiClient, private val db: AppDatabase) {
    private val json get() = client.json

    private suspend fun <T> cached(key: String, serializer: KSerializer<T>, fetch: suspend () -> T): Cached<T> =
        withContext(Dispatchers.IO) {
            try {
                val value = apiCall(json) { fetch() }
                val now = Time.nowIso()
                db.sync().setMeta(SyncMetaEntity(key, json.encodeToString(CacheEntry.serializer(), CacheEntry(now, json.encodeToString(serializer, value)))))
                Cached(value, now, fresh = true)
            } catch (e: Exception) {
                val entry = db.sync().meta(key)?.let {
                    runCatching { json.decodeFromString(CacheEntry.serializer(), it) }.getOrNull()
                } ?: throw e
                Cached(json.decodeFromString(serializer, entry.body), entry.fetchedAt, fresh = false)
            }
        }

    suspend fun debts(): Cached<DebtListDto> = cached("cache.debts", DebtListDto.serializer()) { client.api.debts() }

    suspend fun inventory(): Cached<InventoryListDto> =
        cached("cache.inventory", InventoryListDto.serializer()) { client.api.inventory() }

    suspend fun legal(document: String, lang: String): Cached<LegalDocDto> =
        cached("cache.legal.$document.$lang", LegalDocDto.serializer()) { client.api.legalDocument(document, lang) }
}
