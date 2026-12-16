package com.sgdl.app.ui.screens

import android.Manifest
import android.os.Build
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.navigation.NavHostController
import com.sgdl.app.R
import com.sgdl.app.core.Perms
import com.sgdl.app.core.Time
import com.sgdl.app.sync.SyncEngine
import com.sgdl.app.ui.LocalContainer
import com.sgdl.app.ui.Routes
import com.sgdl.app.ui.common.ErrorBanner
import com.sgdl.app.ui.common.ScreenFrame
import com.sgdl.app.ui.common.SectionCard
import com.sgdl.app.ui.common.errorText
import com.sgdl.app.ui.common.roleLabel
import kotlinx.coroutines.launch

@OptIn(ExperimentalLayoutApi::class)
@Composable
fun HomeScreen(nav: NavHostController) {
    val c = LocalContainer.current
    val session by c.session.state.collectAsStateWithLifecycle()
    val s = session ?: return
    val role = s.user.role
    val scope = rememberCoroutineScope()
    val counts by c.db.orders().observeStatusCounts().collectAsStateWithLifecycle(emptyList())
    val marketCount by c.db.markets().observeCount().collectAsStateWithLifecycle(0)
    val lowStock by c.db.products().observeLowStockCount().collectAsStateWithLifecycle(0)
    val openVisit by remember(s.user.id) { c.db.visits().observeOpen(s.user.id) }.collectAsStateWithLifecycle(null)
    val byStatus = counts.associate { it.status to it.count }

    ScreenFrame(
        title = stringResource(R.string.nav_home),
        actions = {
            IconButton(onClick = { scope.launch { c.syncEngine.run() } }) {
                Icon(Icons.Filled.Refresh, contentDescription = stringResource(R.string.sync_now))
            }
        },
    ) {
        Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(16.dp), verticalArrangement = Arrangement.spacedBy(16.dp)) {
            Text(stringResource(R.string.dashboard_hello, s.user.displayName, roleLabel(role)), style = MaterialTheme.typography.titleLarge)
            SyncSummaryCard(onOpen = { nav.navigate(Routes.SYNC) })

            if (role == Perms.EMPLOYEE) {
                SectionCard(stringResource(R.string.dashboard_current_visit)) {
                    val v = openVisit
                    if (v == null) {
                        Text(stringResource(R.string.dashboard_no_open_visit))
                    } else {
                        Text(stringResource(R.string.dashboard_open_visit_at, v.marketName ?: "—", Time.time(v.checkInAt)))
                        Button(onClick = { nav.navigate(Routes.VISITS) }) { Text(stringResource(R.string.visit_checkout)) }
                    }
                }
                LocationSharingCard()
            }

            FlowRow(horizontalArrangement = Arrangement.spacedBy(12.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                val tiles = buildList {
                    if (role != Perms.STOCKER) add(Triple(R.string.dashboard_active_markets, marketCount, Routes.MARKETS))
                    add(Triple(R.string.dashboard_orders_submitted, byStatus["submitted"] ?: 0, Routes.ORDERS))
                    add(Triple(R.string.dashboard_orders_approved, byStatus["approved"] ?: 0, Routes.ORDERS))
                    add(Triple(R.string.dashboard_orders_prepared, byStatus["prepared"] ?: 0, Routes.ORDERS))
                    if (role == Perms.EMPLOYEE || role == Perms.CEO) add(Triple(R.string.dashboard_orders_rejected, byStatus["rejected"] ?: 0, Routes.ORDERS))
                    if (Perms.readStock(role)) add(Triple(R.string.dashboard_low_stock, lowStock, Routes.INVENTORY))
                }
                for ((label, value, route) in tiles) {
                    Card(Modifier.widthIn(min = 150.dp).clickable { nav.navigate(route) }) {
                        Column(Modifier.padding(16.dp)) {
                            Text(value.toString(), style = MaterialTheme.typography.headlineMedium, color = MaterialTheme.colorScheme.primary)
                            Text(stringResource(label), style = MaterialTheme.typography.bodyMedium)
                        }
                    }
                }
            }

            Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                if (Perms.createOrders(role)) {
                    Button(onClick = { nav.navigate(Routes.newOrder()) }) { Text(stringResource(R.string.order_new)) }
                }
                if (Perms.createMarkets(role)) {
                    OutlinedButton(onClick = { nav.navigate(Routes.MARKET_NEW) }) { Text(stringResource(R.string.market_new)) }
                }
            }
        }
    }
}

/** "Pending operations: n", errors and last sync, with a Sync now button. */
@Composable
fun SyncSummaryCard(onOpen: () -> Unit) {
    val c = LocalContainer.current
    val scope = rememberCoroutineScope()
    val pending by c.db.sync().observePendingCount().collectAsStateWithLifecycle(0)
    val problems by c.db.sync().observeProblems().collectAsStateWithLifecycle(emptyList())
    val lastSync by c.db.sync().observeMeta(SyncEngine.META_LAST_SYNC).collectAsStateWithLifecycle(null)
    val running by c.syncEngine.running.collectAsStateWithLifecycle()
    SectionCard(stringResource(R.string.sync_title), modifier = Modifier.clickable(onClick = onOpen)) {
        Text(stringResource(R.string.sync_pending_count, pending))
        if (problems.isNotEmpty()) {
            Text(stringResource(R.string.sync_errors_count, problems.size), color = MaterialTheme.colorScheme.error)
        }
        Text(
            if (lastSync == null) stringResource(R.string.sync_never) else stringResource(R.string.sync_last, Time.dateTime(lastSync)),
            style = MaterialTheme.typography.bodySmall,
        )
        Button(onClick = { scope.launch { c.syncEngine.run() } }, enabled = !running) {
            Text(stringResource(if (running) R.string.sync_running else R.string.sync_now))
        }
    }
}

/** Employee location sharing: manual opt-in, foreground service, never started automatically. */
@Composable
fun LocationSharingCard() {
    val c = LocalContainer.current
    val context = LocalContext.current
    val state by c.location.state.collectAsStateWithLifecycle()
    val launcher = rememberLauncherForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { result ->
        val granted = result[Manifest.permission.ACCESS_FINE_LOCATION] == true || result[Manifest.permission.ACCESS_COARSE_LOCATION] == true
        if (granted) c.location.start(context) else c.location.update { it.copy(problem = "LOCATION_PERMISSION") }
    }
    SectionCard(stringResource(R.string.location_title)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(
                stringResource(if (state.active) R.string.location_on else R.string.location_off),
                Modifier.weight(1f),
                style = MaterialTheme.typography.titleSmall,
            )
            Switch(
                checked = state.active || state.starting,
                onCheckedChange = { on ->
                    if (on) {
                        val perms = buildList {
                            add(Manifest.permission.ACCESS_FINE_LOCATION)
                            add(Manifest.permission.ACCESS_COARSE_LOCATION)
                            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) add(Manifest.permission.POST_NOTIFICATIONS)
                        }
                        launcher.launch(perms.toTypedArray())
                    } else {
                        c.location.stop(context)
                    }
                },
            )
        }
        Text(stringResource(R.string.location_explanation), style = MaterialTheme.typography.bodySmall)
        if (state.active && state.lastSentAt != null) {
            Text(stringResource(R.string.location_last_sent, Time.time(state.lastSentAt)), style = MaterialTheme.typography.bodySmall)
        }
        state.problem?.let { ErrorBanner(errorText(it), Modifier.fillMaxWidth()) }
    }
}
