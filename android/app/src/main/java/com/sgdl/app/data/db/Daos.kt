package com.sgdl.app.data.db

import androidx.room.Dao
import androidx.room.Insert
import androidx.room.Query
import androidx.room.Upsert
import kotlinx.coroutines.flow.Flow

@Dao
interface MarketDao {
    @Query(
        """SELECT * FROM markets WHERE isActive = 1 AND (:q = '' OR name LIKE '%' || :q || '%'
           OR phone LIKE '%' || :q || '%' OR wilaya LIKE '%' || :q || '%' OR municipality LIKE '%' || :q || '%')
           ORDER BY name COLLATE NOCASE""",
    )
    fun observeActive(q: String): Flow<List<MarketEntity>>

    @Query("SELECT * FROM markets WHERE isActive = 1 ORDER BY name COLLATE NOCASE")
    suspend fun active(): List<MarketEntity>

    @Query("SELECT * FROM markets WHERE id = :id")
    fun observe(id: String): Flow<MarketEntity?>

    @Query("SELECT * FROM markets WHERE id = :id")
    suspend fun get(id: String): MarketEntity?

    @Query("SELECT COUNT(*) FROM markets WHERE isActive = 1")
    fun observeCount(): Flow<Int>

    @Upsert
    suspend fun upsert(rows: List<MarketEntity>)

    @Query("DELETE FROM markets WHERE id IN (:ids)")
    suspend fun delete(ids: List<String>)
}

@Dao
interface NoteDao {
    @Query("SELECT * FROM market_notes WHERE marketId = :marketId ORDER BY createdAt DESC")
    fun observeForMarket(marketId: String): Flow<List<NoteEntity>>

    @Upsert
    suspend fun upsert(rows: List<NoteEntity>)

    @Query("DELETE FROM market_notes WHERE id IN (:ids)")
    suspend fun delete(ids: List<String>)
}

@Dao
interface VisitDao {
    @Query("SELECT * FROM visits WHERE employeeId = :employeeId AND status = 'open' ORDER BY checkInAt DESC LIMIT 1")
    fun observeOpen(employeeId: String): Flow<VisitEntity?>

    @Query("SELECT * FROM visits WHERE employeeId = :employeeId AND status = 'open' LIMIT 1")
    suspend fun open(employeeId: String): VisitEntity?

    @Query("SELECT * FROM visits ORDER BY checkInAt DESC LIMIT :limit")
    fun observeRecent(limit: Int): Flow<List<VisitEntity>>

    @Query("SELECT * FROM visits WHERE marketId = :marketId ORDER BY checkInAt DESC LIMIT 20")
    fun observeForMarket(marketId: String): Flow<List<VisitEntity>>

    @Query("SELECT * FROM visits WHERE id = :id")
    suspend fun get(id: String): VisitEntity?

    @Upsert
    suspend fun upsert(rows: List<VisitEntity>)

    @Query("DELETE FROM visits WHERE id IN (:ids)")
    suspend fun delete(ids: List<String>)
}

@Dao
interface ProductDao {
    @Query(
        """SELECT * FROM products WHERE isActive = 1 AND (:q = '' OR name LIKE '%' || :q || '%'
           OR brand LIKE '%' || :q || '%' OR categoryName LIKE '%' || :q || '%') ORDER BY name COLLATE NOCASE""",
    )
    fun observeActive(q: String): Flow<List<ProductEntity>>

    @Query("SELECT * FROM products WHERE id IN (:ids)")
    suspend fun byIds(ids: List<String>): List<ProductEntity>

    @Query("SELECT COUNT(*) FROM products WHERE isActive = 1 AND lowStock = 1")
    fun observeLowStockCount(): Flow<Int>

    @Upsert
    suspend fun upsert(rows: List<ProductEntity>)
}

@Dao
interface CategoryDao {
    @Upsert
    suspend fun upsert(rows: List<CategoryEntity>)
}

@Dao
interface MarketPriceDao {
    @Query("SELECT * FROM market_prices WHERE marketId = :marketId")
    suspend fun forMarket(marketId: String): List<MarketPriceEntity>

    @Upsert
    suspend fun upsert(rows: List<MarketPriceEntity>)
}

data class StatusCount(val status: String, val count: Int)

@Dao
interface OrderDao {
    @Query(
        """SELECT * FROM orders WHERE (:status = '' OR status = :status)
           AND (:q = '' OR orderNumber LIKE '%' || :q || '%' OR marketName LIKE '%' || :q || '%')
           ORDER BY createdAt DESC LIMIT 300""",
    )
    fun observeList(status: String, q: String): Flow<List<OrderEntity>>

    @Query("SELECT * FROM orders WHERE marketId = :marketId ORDER BY createdAt DESC LIMIT 20")
    fun observeForMarket(marketId: String): Flow<List<OrderEntity>>

    @Query("SELECT * FROM orders WHERE id = :id")
    fun observe(id: String): Flow<OrderEntity?>

    @Query("SELECT * FROM orders WHERE id = :id")
    suspend fun get(id: String): OrderEntity?

    @Query("SELECT * FROM orders WHERE invoiceId = :invoiceId")
    suspend fun byInvoice(invoiceId: String): OrderEntity?

    @Query("SELECT status, COUNT(*) AS count FROM orders GROUP BY status")
    fun observeStatusCounts(): Flow<List<StatusCount>>

    @Upsert
    suspend fun upsert(rows: List<OrderEntity>)

    @Query("DELETE FROM orders WHERE id IN (:ids)")
    suspend fun delete(ids: List<String>)
}

@Dao
interface InvoiceDao {
    @Upsert
    suspend fun upsert(rows: List<InvoiceEntity>)
}

data class PaymentRow(
    val id: String,
    val invoiceId: String,
    val amountCentimes: Long,
    val method: String,
    val note: String?,
    val paidAt: String,
    val localOnly: Boolean,
    val orderId: String?,
    val orderNumber: String?,
    val marketName: String?,
)

@Dao
interface PaymentDao {
    @Query("SELECT * FROM payments WHERE invoiceId = :invoiceId ORDER BY paidAt")
    fun observeForInvoice(invoiceId: String): Flow<List<PaymentEntity>>

    @Query("SELECT COALESCE(SUM(amountCentimes), 0) FROM payments WHERE invoiceId = :invoiceId")
    suspend fun paidForInvoice(invoiceId: String): Long

    @Query(
        """SELECT p.id, p.invoiceId, p.amountCentimes, p.method, p.note, p.paidAt, p.localOnly,
                  o.id AS orderId, o.orderNumber, o.marketName
           FROM payments p LEFT JOIN orders o ON o.invoiceId = p.invoiceId
           ORDER BY p.paidAt DESC LIMIT :limit""",
    )
    fun observeRecent(limit: Int): Flow<List<PaymentRow>>

    @Upsert
    suspend fun upsert(rows: List<PaymentEntity>)

    @Query("DELETE FROM payments WHERE id = :id AND localOnly = 1")
    suspend fun deleteLocalOnly(id: String)
}

@Dao
interface SyncDao {
    @Insert
    suspend fun insert(op: SyncOpEntity): Long

    @Query("SELECT * FROM sync_queue WHERE status = 'pending' ORDER BY seq LIMIT :limit")
    suspend fun pending(limit: Int): List<SyncOpEntity>

    @Query("SELECT * FROM sync_queue WHERE seq = :seq")
    suspend fun get(seq: Long): SyncOpEntity?

    @Query("UPDATE sync_queue SET status = :status, updated_at = :now WHERE seq IN (:seqs)")
    suspend fun setStatus(seqs: List<Long>, status: String, now: String)

    @Query("UPDATE sync_queue SET status = 'pending' WHERE status = 'syncing'")
    suspend fun resetSyncing()

    @Query(
        """UPDATE sync_queue SET status = :status, attempts = attempts + 1, error_code = :code,
           error_message = :message, error_details = :details, updated_at = :now WHERE seq = :seq""",
    )
    suspend fun setResult(seq: Long, status: String, code: String?, message: String?, details: String?, now: String)

    @Query(
        """UPDATE sync_queue SET status = 'pending', client_uuid = :newClientUuid, payload = :payload,
           error_code = NULL, error_message = NULL, error_details = NULL, updated_at = :now WHERE seq = :seq""",
    )
    suspend fun requeue(seq: Long, newClientUuid: String, payload: String, now: String)

    @Query("DELETE FROM sync_queue WHERE seq = :seq")
    suspend fun delete(seq: Long)

    /** Later pending operations that need the record [id] (same record, or a reference to it). */
    @Query(
        """SELECT * FROM sync_queue WHERE status = 'pending' AND seq > :afterSeq
           AND (entity_id = :id OR (',' || refs || ',') LIKE '%,' || :id || ',%') ORDER BY seq""",
    )
    suspend fun dependents(id: String, afterSeq: Long): List<SyncOpEntity>

    @Query("SELECT DISTINCT entity_id FROM sync_queue WHERE status IN ('pending', 'syncing') AND entity_id IS NOT NULL")
    suspend fun busyEntityIds(): List<String>

    @Query("SELECT COUNT(*) FROM sync_queue WHERE status IN ('pending', 'syncing')")
    fun observePendingCount(): Flow<Int>

    @Query("SELECT COUNT(*) FROM sync_queue")
    suspend fun totalCount(): Int

    @Query("SELECT * FROM sync_queue WHERE status IN ('failed', 'conflict') ORDER BY seq")
    fun observeProblems(): Flow<List<SyncOpEntity>>

    @Query("SELECT * FROM sync_queue WHERE status IN ('failed', 'conflict') ORDER BY seq")
    suspend fun problems(): List<SyncOpEntity>

    @Query("SELECT * FROM sync_queue WHERE status IN ('pending', 'syncing') ORDER BY seq")
    fun observePending(): Flow<List<SyncOpEntity>>

    @Query("SELECT entity_id FROM sync_queue WHERE entity_id IS NOT NULL")
    fun observeQueuedEntityIds(): Flow<List<String>>

    @Query("SELECT value FROM sync_meta WHERE `key` = :key")
    suspend fun meta(key: String): String?

    @Query("SELECT value FROM sync_meta WHERE `key` = :key")
    fun observeMeta(key: String): Flow<String?>

    @Upsert
    suspend fun setMeta(row: SyncMetaEntity)

    @Query("DELETE FROM sync_meta WHERE `key` = :key")
    suspend fun deleteMeta(key: String)

    @Insert
    suspend fun logConflict(row: ConflictEntity): Long

    @Query("UPDATE conflicts SET dismissed = 1, dismissed_at = :now WHERE client_uuid = :clientUuid AND dismissed = 0")
    suspend fun dismissConflict(clientUuid: String, now: String)

    @Query("SELECT * FROM conflicts ORDER BY id DESC LIMIT 100")
    fun observeConflictLog(): Flow<List<ConflictEntity>>
}
