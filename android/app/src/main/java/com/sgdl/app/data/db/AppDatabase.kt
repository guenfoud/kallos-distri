package com.sgdl.app.data.db

import android.content.Context
import androidx.room.Database
import androidx.room.Room
import androidx.room.RoomDatabase

@Database(
    entities = [
        MarketEntity::class,
        NoteEntity::class,
        VisitEntity::class,
        ProductEntity::class,
        CategoryEntity::class,
        MarketPriceEntity::class,
        OrderEntity::class,
        InvoiceEntity::class,
        PaymentEntity::class,
        SyncOpEntity::class,
        SyncMetaEntity::class,
        ConflictEntity::class,
    ],
    version = 1,
    exportSchema = false,
)
abstract class AppDatabase : RoomDatabase() {
    abstract fun markets(): MarketDao
    abstract fun notes(): NoteDao
    abstract fun visits(): VisitDao
    abstract fun products(): ProductDao
    abstract fun categories(): CategoryDao
    abstract fun marketPrices(): MarketPriceDao
    abstract fun orders(): OrderDao
    abstract fun invoices(): InvoiceDao
    abstract fun payments(): PaymentDao
    abstract fun sync(): SyncDao

    /** Mirror tables only: the outgoing queue and the conflict log are never wiped here. */
    fun clearMirror() {
        runInTransaction {
            val db = openHelper.writableDatabase
            for (t in listOf("markets", "market_notes", "visits", "products", "categories", "market_prices", "orders", "invoices", "payments")) {
                db.execSQL("DELETE FROM $t")
            }
            db.execSQL("DELETE FROM sync_meta WHERE `key` NOT IN ('owner_user_id')")
        }
    }

    companion object {
        fun create(context: Context): AppDatabase =
            Room.databaseBuilder(context, AppDatabase::class.java, "kallos.db").build()
    }
}
