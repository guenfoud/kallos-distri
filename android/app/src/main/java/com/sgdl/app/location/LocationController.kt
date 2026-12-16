package com.sgdl.app.location

import android.Manifest
import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.location.Location
import android.location.LocationManager
import android.os.Build
import androidx.core.content.ContextCompat
import androidx.core.location.LocationManagerCompat
import android.os.CancellationSignal
import com.sgdl.app.R
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withTimeoutOrNull
import kotlin.coroutines.resume

/** What the location-sharing screen shows. */
data class SharingState(
    val active: Boolean = false,
    val starting: Boolean = false,
    val lastSentAt: String? = null,
    /** Error code of the last problem (NETWORK, LOCATION_SESSION_MISMATCH, …). */
    val problem: String? = null,
)

/**
 * Live location sharing for employees: only when they switch it on, as a foreground
 * service with a permanent notification. Never started automatically (not at boot, not
 * after the app restarts); stopping deletes the position on the server; signing out stops it.
 */
class LocationController(private val app: Context) {
    private val _state = MutableStateFlow(SharingState())
    val state: StateFlow<SharingState> = _state.asStateFlow()

    internal fun update(transform: (SharingState) -> SharingState) {
        _state.value = transform(_state.value)
    }

    fun hasPermission(): Boolean =
        ContextCompat.checkSelfPermission(app, Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED ||
            ContextCompat.checkSelfPermission(app, Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED

    fun createChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val nm = app.getSystemService(NotificationManager::class.java)
            nm.createNotificationChannel(
                NotificationChannel(CHANNEL_ID, app.getString(R.string.location_channel), NotificationManager.IMPORTANCE_LOW).apply {
                    description = app.getString(R.string.location_channel_description)
                    setShowBadge(false)
                },
            )
        }
    }

    /** Starts sharing. Call only from a tap by the person, with the location permission granted. */
    fun start(context: Context) {
        if (!hasPermission()) {
            update { it.copy(problem = "LOCATION_PERMISSION") }
            return
        }
        update { it.copy(starting = true, problem = null) }
        ContextCompat.startForegroundService(context, Intent(context, LocationShareService::class.java).setAction(LocationShareService.ACTION_START))
    }

    /** Stops sharing and deletes the position on the server. */
    fun stop(context: Context) {
        if (!_state.value.active && !_state.value.starting) return
        context.startService(Intent(context, LocationShareService::class.java).setAction(LocationShareService.ACTION_STOP))
    }

    /** Stops the service without calling the server (sign-out: the server's logout ends sharing). */
    fun stopLocal(context: Context) {
        if (!_state.value.active && !_state.value.starting) return
        context.stopService(Intent(context, LocationShareService::class.java))
        _state.value = SharingState()
    }

    /** One current position for check-in / market creation, or null (no permission, timeout, off). */
    suspend fun currentLocation(timeoutMs: Long = 15_000): Location? {
        if (!hasPermission()) return null
        val lm = app.getSystemService(Context.LOCATION_SERVICE) as LocationManager
        val provider = when {
            lm.isProviderEnabled(LocationManager.GPS_PROVIDER) -> LocationManager.GPS_PROVIDER
            lm.isProviderEnabled(LocationManager.NETWORK_PROVIDER) -> LocationManager.NETWORK_PROVIDER
            else -> return null
        }
        return withTimeoutOrNull(timeoutMs) {
            suspendCancellableCoroutine { cont ->
                val signal = CancellationSignal()
                cont.invokeOnCancellation { signal.cancel() }
                try {
                    LocationManagerCompat.getCurrentLocation(lm, provider, signal, ContextCompat.getMainExecutor(app)) { loc ->
                        if (cont.isActive) cont.resume(loc)
                    }
                } catch (e: SecurityException) {
                    if (cont.isActive) cont.resume(null)
                }
            }
        }
    }

    companion object {
        const val CHANNEL_ID = "location_sharing"
    }
}
