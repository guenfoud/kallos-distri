package com.sgdl.app.data.repo

import android.content.Context
import com.sgdl.app.data.api.ApiClient
import com.sgdl.app.data.api.ChangePasswordRequest
import com.sgdl.app.data.api.LegalAcceptRequest
import com.sgdl.app.data.api.LoginRequest
import com.sgdl.app.data.api.LogoutRequest
import com.sgdl.app.data.api.SessionDto
import com.sgdl.app.data.api.SettingsPatch
import com.sgdl.app.data.api.apiCall
import com.sgdl.app.data.api.orThrow
import com.sgdl.app.data.db.AppDatabase
import com.sgdl.app.data.db.SyncMetaEntity
import com.sgdl.app.data.session.SessionStore
import com.sgdl.app.location.LocationController
import com.sgdl.app.sync.SyncScheduler
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

class AuthRepository(
    private val context: Context,
    private val client: ApiClient,
    private val session: SessionStore,
    private val db: AppDatabase,
    private val location: LocationController,
    private val scheduler: SyncScheduler,
) {
    private val api get() = client.api
    private val json get() = client.json

    /**
     * Signs in. The device's local data belongs to one account at a time: when another
     * account signs in, the previous account's data is erased, unless it still has
     * operations that were not sent; then sign-in is refused, so nothing is lost or sent
     * under the wrong name.
     */
    suspend fun login(login: String, password: String): SessionDto = withContext(Dispatchers.IO) {
        val dto = apiCall(json) { api.login(LoginRequest(login.trim(), password)) }
        val owner = db.sync().meta(OWNER)
        if (owner != null && owner != dto.user.id) {
            if (db.sync().totalCount() > 0) {
                // Not saved: revoke the session we just opened (no Authorization header yet).
                runCatching { api.logout(LogoutRequest(dto.refreshToken)) }
                throw LocalRuleException("DEVICE_HAS_UNSYNCED_DATA")
            }
            wipeAccountData()
        }
        db.sync().setMeta(SyncMetaEntity(OWNER, dto.user.id))
        session.saveSession(dto)
        scheduler.schedulePeriodic()
        scheduler.syncSoon()
        dto
    }

    suspend fun changePassword(current: String, new: String) = withContext(Dispatchers.IO) {
        val dto = apiCall(json) { api.changePassword(ChangePasswordRequest(current, new)) }
        session.saveSession(dto)
    }

    suspend fun acceptLegal(termsVersion: String, privacyVersion: String) = withContext(Dispatchers.IO) {
        apiCall(json) { api.acceptLegal(LegalAcceptRequest("terms", termsVersion)) }.orThrow(json)
        apiCall(json) { api.acceptLegal(LegalAcceptRequest("privacy", privacyVersion)) }.orThrow(json)
        refreshMe()
    }

    suspend fun refreshMe() = withContext(Dispatchers.IO) {
        session.saveSession(apiCall(json) { api.me() })
    }

    suspend fun saveLanguage(language: String) = withContext(Dispatchers.IO) {
        session.update { it.copy(preferences = it.preferences.copy(language = language)) }
        apiCall(json) { api.updateSettings(SettingsPatch(language)) }.orThrow(json)
    }

    suspend fun unsyncedCount(): Int = withContext(Dispatchers.IO) { db.sync().totalCount() }

    /**
     * Signs out: stops location sharing on this device (the server's logout also ends it),
     * revokes the refresh token, and erases this account's local data, unless operations
     * are still waiting to be sent: those stay, with the data they need, for this account's
     * next sign-in.
     */
    suspend fun logout() = withContext(Dispatchers.IO) {
        location.stopLocal(context)
        runCatching { apiCall(json) { api.logout(LogoutRequest(session.refreshToken)) } }
        scheduler.cancel()
        if (db.sync().totalCount() == 0) wipeAccountData()
        session.clear()
    }

    private fun wipeAccountData() {
        db.clearMirror()
        db.openHelper.writableDatabase.execSQL("DELETE FROM conflicts")
        db.openHelper.writableDatabase.execSQL("DELETE FROM sync_meta")
    }

    private companion object {
        const val OWNER = "owner_user_id"
    }
}
