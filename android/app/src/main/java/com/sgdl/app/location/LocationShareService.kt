package com.sgdl.app.location

import android.annotation.SuppressLint
import android.app.Notification
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.location.Location
import android.location.LocationManager
import android.os.Build
import android.os.IBinder
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat
import androidx.core.location.LocationListenerCompat
import androidx.core.location.LocationManagerCompat
import androidx.core.location.LocationRequestCompat
import com.sgdl.app.KallosApp
import com.sgdl.app.MainActivity
import com.sgdl.app.R
import com.sgdl.app.core.Time
import com.sgdl.app.data.api.ApiException
import com.sgdl.app.data.api.LocationStartRequest
import com.sgdl.app.data.api.LocationStopRequest
import com.sgdl.app.data.api.LocationUpdateRequest
import com.sgdl.app.data.api.NetworkException
import com.sgdl.app.data.api.apiCall
import com.sgdl.app.data.api.orThrow
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive

/** Foreground service (type location) posting the position about every 30 seconds. */
class LocationShareService : Service() {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private var loop: Job? = null
    private var sessionId: String? = null

    @Volatile
    private var latest: Location? = null

    private val listener = LocationListenerCompat { latest = it }
    private val container get() = (application as KallosApp).container
    private val controller get() = container.location

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            ACTION_STOP -> stopSharing(notifyServer = true)
            else -> if (loop == null) begin() // a START while already sharing does nothing
        }
        return START_NOT_STICKY // never restarted by the system on its own
    }

    private fun begin() {
        if (!controller.hasPermission()) {
            controller.update { it.copy(starting = false, problem = "LOCATION_PERMISSION") }
            stopSelf()
            return
        }
        val type = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION else 0
        ServiceCompat.startForeground(this, NOTIFICATION_ID, notification(), type)
        requestUpdates()
        loop = scope.launch { shareLoop() }
    }

    @SuppressLint("MissingPermission") // checked in begin()
    private fun requestUpdates() {
        val lm = getSystemService(Context.LOCATION_SERVICE) as LocationManager
        val request = LocationRequestCompat.Builder(INTERVAL_MS)
            .setMinUpdateIntervalMillis(INTERVAL_MS / 2)
            .setQuality(LocationRequestCompat.QUALITY_BALANCED_POWER_ACCURACY)
            .build()
        for (provider in listOf(LocationManager.GPS_PROVIDER, LocationManager.NETWORK_PROVIDER)) {
            try {
                if (lm.isProviderEnabled(provider)) {
                    lm.getLastKnownLocation(provider)?.let { if (latest == null || it.time > latest!!.time) latest = it }
                    LocationManagerCompat.requestLocationUpdates(lm, provider, request, ContextCompat.getMainExecutor(this), listener)
                }
            } catch (_: SecurityException) {
            } catch (_: IllegalArgumentException) {
            }
        }
    }

    private suspend fun shareLoop() {
        val json = container.client.json
        val api = container.client.api
        val first = latest
        val sid = try {
            apiCall(json) { api.locationStart(LocationStartRequest(first?.latitude, first?.longitude, first?.accuracy?.toDouble())) }.sessionId
        } catch (e: Exception) {
            controller.update { it.copy(starting = false, active = false, problem = codeOf(e)) }
            withContext(Dispatchers.Main) { shutdown() }
            return
        }
        sessionId = sid
        controller.update { SharingState(active = true, lastSentAt = Time.nowIso()) }
        while (scope.isActive) {
            delay(INTERVAL_MS)
            val loc = latest
            val fresh = loc != null && System.currentTimeMillis() - loc.time < FRESH_MS
            val body = LocationUpdateRequest(
                sessionId = sid,
                lat = if (fresh) loc!!.latitude else null,
                lng = if (fresh) loc!!.longitude else null,
                accuracy = if (fresh && loc!!.hasAccuracy()) loc.accuracy.toDouble() else null,
                status = if (fresh) "live" else "unavailable",
            )
            try {
                apiCall(json) { api.locationUpdate(body) }.orThrow(json)
                controller.update { it.copy(lastSentAt = Time.nowIso(), problem = null) }
            } catch (e: ApiException) {
                when {
                    e.code == "LOCATION_THROTTLED" -> {
                        val wait = ((e.details as? JsonObject)?.get("retryAfterSec") as? JsonPrimitive)?.intOrNull ?: 10
                        delay(wait * 1_000L)
                    }
                    // Restarted on another device, or signed out / password changed: stop here.
                    e.code == "LOCATION_SESSION_MISMATCH" || e.status == 401 || e.status == 403 -> {
                        controller.update { SharingState(problem = e.code) }
                        withContext(Dispatchers.Main) { shutdown() }
                        return
                    }
                    else -> controller.update { it.copy(problem = e.code) }
                }
            } catch (e: NetworkException) {
                controller.update { it.copy(problem = "NETWORK") } // keep trying while the person shares
            }
        }
    }

    private fun stopSharing(notifyServer: Boolean) {
        val sid = sessionId
        loop?.cancel()
        scope.launch {
            if (notifyServer) {
                withContext(NonCancellable) {
                    try {
                        val json = container.client.json
                        apiCall(json) { container.client.api.locationStop(LocationStopRequest(sid)) }.orThrow(json)
                    } catch (e: Exception) {
                        controller.update { it.copy(problem = codeOf(e)) }
                    }
                }
            }
            withContext(Dispatchers.Main) { shutdown() }
        }
    }

    /** Unregisters the location listener; if the permission was revoked meanwhile, nothing is registered any more. */
    private fun removeLocationUpdates() {
        val lm = getSystemService(Context.LOCATION_SERVICE) as LocationManager
        try {
            LocationManagerCompat.removeUpdates(lm, listener)
        } catch (e: SecurityException) {
            // nothing to remove
        }
    }

    private fun shutdown() {
        removeLocationUpdates()
        val problem = controller.state.value.problem
        controller.update { SharingState(problem = problem) }
        ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE)
        stopSelf()
    }

    override fun onDestroy() {
        removeLocationUpdates()
        scope.cancel()
        controller.update { it.copy(active = false, starting = false) }
        super.onDestroy()
    }

    private fun codeOf(e: Exception) = when (e) {
        is ApiException -> e.code
        is NetworkException -> "NETWORK"
        else -> "INTERNAL"
    }

    private fun notification(): Notification {
        val open = PendingIntent.getActivity(
            this, 0, Intent(this, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
        )
        val stop = PendingIntent.getService(
            this, 1, Intent(this, LocationShareService::class.java).setAction(ACTION_STOP),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
        )
        return NotificationCompat.Builder(this, LocationController.CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_stat_location)
            .setContentTitle(getString(R.string.location_notification_title))
            .setContentText(getString(R.string.location_notification_text))
            .setStyle(NotificationCompat.BigTextStyle().bigText(getString(R.string.location_notification_text)))
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setCategory(NotificationCompat.CATEGORY_SERVICE)
            .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
            .setContentIntent(open)
            .addAction(0, getString(R.string.location_stop), stop)
            .build()
    }

    companion object {
        const val ACTION_START = "com.sgdl.app.location.START"
        const val ACTION_STOP = "com.sgdl.app.location.STOP"
        private const val NOTIFICATION_ID = 42
        private const val INTERVAL_MS = 30_000L
        private const val FRESH_MS = 120_000L
    }
}
