package com.sgdl.app.ui.screens

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ExitToApp
import androidx.compose.material.icons.automirrored.filled.List
import androidx.compose.material.icons.filled.Build
import androidx.compose.material.icons.filled.DateRange
import androidx.compose.material.icons.filled.Info
import androidx.compose.material.icons.filled.LocationOn
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material.icons.filled.Settings
import androidx.compose.material.icons.filled.Star
import androidx.compose.material.icons.filled.Warning
import androidx.compose.material3.Button
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.ListItem
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.navigation.NavHostController
import com.sgdl.app.BuildConfig
import com.sgdl.app.R
import com.sgdl.app.core.Perms
import com.sgdl.app.ui.LocalContainer
import com.sgdl.app.ui.Routes
import com.sgdl.app.ui.common.ConfirmDialog
import com.sgdl.app.ui.common.LabeledValue
import com.sgdl.app.ui.common.ScreenFrame
import com.sgdl.app.ui.common.SectionCard
import com.sgdl.app.ui.common.roleLabel
import com.sgdl.app.ui.topDestinations
import kotlinx.coroutines.launch

/** Everything a role may open that is not in its bottom bar. */
@Composable
fun MoreScreen(nav: NavHostController) {
    val c = LocalContainer.current
    val session by c.session.state.collectAsStateWithLifecycle()
    val me = session?.user ?: return
    val inBar = topDestinations(me.role).map { it.route }.toSet()
    val problems by c.db.sync().observeProblems().collectAsStateWithLifecycle(emptyList())
    val pending by c.db.sync().observePendingCount().collectAsStateWithLifecycle(0)

    data class Entry(val route: String, val label: Int, val icon: ImageVector, val visible: Boolean, val extra: String? = null)

    val entries = listOf(
        Entry(Routes.MARKETS, R.string.nav_markets, Icons.Filled.LocationOn, me.role != Perms.STOCKER),
        Entry(Routes.VISITS, R.string.nav_visits, Icons.Filled.DateRange, Perms.readVisits(me.role)),
        Entry(Routes.PRODUCTS, R.string.nav_products, Icons.AutoMirrored.Filled.List, true),
        Entry(Routes.INVENTORY, R.string.nav_inventory, Icons.Filled.Build, Perms.readInventory(me.role)),
        Entry(Routes.DEBTS, R.string.nav_debts, Icons.Filled.Warning, Perms.readDebts(me.role)),
        Entry(Routes.PAYMENTS, R.string.payments, Icons.Filled.Star, Perms.readPayments(me.role)),
        Entry(
            Routes.SYNC, R.string.sync_title, Icons.Filled.Refresh, true,
            extra = if (problems.isNotEmpty()) stringResource(R.string.sync_errors_count, problems.size) else stringResource(R.string.sync_pending_count, pending),
        ),
        Entry(Routes.SETTINGS, R.string.settings, Icons.Filled.Settings, true),
        Entry(Routes.LEGAL, R.string.legal_title, Icons.Filled.Info, true),
    ).filter { it.visible && it.route !in inBar }

    ScreenFrame(stringResource(R.string.nav_more)) {
        Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState())) {
            for (e in entries) {
                val extra = e.extra
                val extraColor = if (e.route == Routes.SYNC && problems.isNotEmpty()) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurfaceVariant
                ListItem(
                    headlineContent = { Text(stringResource(e.label)) },
                    supportingContent = if (extra != null) {
                        { Text(extra, color = extraColor) }
                    } else {
                        null
                    },
                    leadingContent = { Icon(e.icon, contentDescription = null) },
                    modifier = Modifier.clickable { nav.navigate(e.route) },
                )
                HorizontalDivider()
            }
            LogoutItem()
        }
    }
}

/** Sign out, warning first when operations are still waiting to be sent. */
@Composable
fun LogoutItem() {
    val c = LocalContainer.current
    val scope = rememberCoroutineScope()
    var unsynced by remember { mutableIntStateOf(-1) }
    ListItem(
        headlineContent = { Text(stringResource(R.string.logout)) },
        leadingContent = { Icon(Icons.AutoMirrored.Filled.ExitToApp, contentDescription = null) },
        modifier = Modifier.clickable { scope.launch { unsynced = c.auth.unsyncedCount() } },
    )
    if (unsynced >= 0) {
        ConfirmDialog(
            title = stringResource(R.string.logout),
            text = if (unsynced > 0) pluralStringResource(R.plurals.logout_unsynced, unsynced, unsynced) else stringResource(R.string.logout_confirm),
            confirmLabel = stringResource(R.string.logout),
            onConfirm = {
                unsynced = -1
                scope.launch { c.auth.logout() }
            },
            onDismiss = { unsynced = -1 },
        )
    }
}

@Composable
fun SettingsScreen(nav: NavHostController, onBack: () -> Unit) {
    val c = LocalContainer.current
    val scope = rememberCoroutineScope()
    val session by c.session.state.collectAsStateWithLifecycle()
    val s = session ?: return
    var languageError by remember { mutableStateOf(false) }

    ScreenFrame(stringResource(R.string.settings), onBack = onBack) {
        Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(16.dp), verticalArrangement = Arrangement.spacedBy(16.dp)) {
            SectionCard(stringResource(R.string.settings_account)) {
                LabeledValue(stringResource(R.string.settings_name), s.user.displayName)
                LabeledValue(stringResource(R.string.settings_username), s.user.username)
                LabeledValue(stringResource(R.string.settings_role), roleLabel(s.user.role))
                OutlinedButton(onClick = { nav.navigate(Routes.PASSWORD) }) { Text(stringResource(R.string.password_change)) }
            }
            SectionCard(stringResource(R.string.settings_language)) {
                LanguagePicker(onPicked = { tag ->
                    // Saved in the account too, so the web app and other devices follow.
                    scope.launch { languageError = runCatching { c.auth.saveLanguage(tag) }.isFailure }
                })
                if (languageError) Text(stringResource(R.string.settings_language_not_saved), style = MaterialTheme.typography.bodySmall)
            }
            if (Perms.shareLocation(s.user.role)) LocationSharingCard()
            SectionCard(stringResource(R.string.settings_about)) {
                LabeledValue(stringResource(R.string.settings_version), "${BuildConfig.VERSION_NAME} (${BuildConfig.VERSION_CODE})")
                LabeledValue(stringResource(R.string.settings_server), BuildConfig.API_BASE_URL)
                Button(onClick = { nav.navigate(Routes.LEGAL) }, modifier = Modifier.fillMaxWidth()) { Text(stringResource(R.string.legal_title)) }
            }
            LogoutItem()
        }
    }
}
