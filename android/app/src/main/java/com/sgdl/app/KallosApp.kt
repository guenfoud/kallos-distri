package com.sgdl.app

import android.app.Application
import com.sgdl.app.data.api.ApiClient
import com.sgdl.app.data.db.AppDatabase
import com.sgdl.app.data.repo.AuthRepository
import com.sgdl.app.data.repo.OfflineRepository
import com.sgdl.app.data.repo.OnlineRepository
import com.sgdl.app.data.session.SessionStore
import com.sgdl.app.location.LocationController
import com.sgdl.app.sync.ApiSyncRemote
import com.sgdl.app.sync.RoomSyncLocal
import com.sgdl.app.sync.SyncEngine
import com.sgdl.app.sync.SyncScheduler
import org.maplibre.android.MapLibre

/** Manual dependency container: one instance of each service for the whole process. */
class AppContainer(app: Application) {
    val session = SessionStore(app, com.sgdl.app.data.api.AppJson)
    val client = ApiClient(BuildConfig.API_BASE_URL, session, "KallosDistri-Android/${BuildConfig.VERSION_NAME}")
    val db: AppDatabase = AppDatabase.create(app)
    val scheduler = SyncScheduler(app)
    val syncEngine = SyncEngine(ApiSyncRemote(client), RoomSyncLocal(db, client.json))
    val location = LocationController(app)
    val repo = OfflineRepository(db, client.json, session) { scheduler.syncSoon() }
    val online = OnlineRepository(client, db)
    val auth = AuthRepository(app, client, session, db, location, scheduler)
}

class KallosApp : Application() {
    lateinit var container: AppContainer
        private set

    override fun onCreate() {
        super.onCreate()
        MapLibre.getInstance(this)
        container = AppContainer(this)
        container.location.createChannel()
        if (container.session.current != null) container.scheduler.schedulePeriodic()
    }
}
