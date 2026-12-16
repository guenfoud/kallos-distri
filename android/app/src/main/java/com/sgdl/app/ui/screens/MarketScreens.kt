package com.sgdl.app.ui.screens

import android.Manifest
import android.content.ActivityNotFoundException
import android.content.Intent
import android.net.Uri
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.Search
import androidx.compose.material3.Button
import androidx.compose.material3.Checkbox
import androidx.compose.material3.FilterChip
import androidx.compose.material3.FloatingActionButton
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.ListItem
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.navigation.NavHostController
import com.sgdl.app.R
import com.sgdl.app.core.Perms
import com.sgdl.app.core.Time
import com.sgdl.app.data.db.MarketEntity
import com.sgdl.app.data.repo.MarketInput
import com.sgdl.app.ui.LocalContainer
import com.sgdl.app.ui.Routes
import com.sgdl.app.ui.common.Badge
import com.sgdl.app.ui.common.ConfirmDialog
import com.sgdl.app.ui.common.EmptyState
import com.sgdl.app.ui.common.ErrorBanner
import com.sgdl.app.ui.common.ErrorTexts
import com.sgdl.app.ui.common.FormColumn
import com.sgdl.app.ui.common.InfoBanner
import com.sgdl.app.ui.common.LabeledValue
import com.sgdl.app.ui.common.ScreenFrame
import com.sgdl.app.ui.common.SectionCard
import com.sgdl.app.ui.common.TextInput
import com.sgdl.app.ui.common.money
import com.sgdl.app.ui.common.orderStatusColor
import com.sgdl.app.ui.common.orderStatusLabel
import com.sgdl.app.ui.common.visitResultLabel
import com.sgdl.app.ui.common.visitStatusLabel
import com.sgdl.app.ui.theme.StatusColors
import kotlinx.coroutines.launch
import java.util.Locale

@Composable
fun NotSyncedBadge() {
    Badge(stringResource(R.string.badge_not_synced), StatusColors.warning)
}

@Composable
fun SearchField(value: String, onChange: (String) -> Unit, modifier: Modifier = Modifier) {
    OutlinedTextField(
        value = value,
        onValueChange = onChange,
        placeholder = { Text(stringResource(R.string.search)) },
        leadingIcon = { Icon(Icons.Filled.Search, contentDescription = null) },
        singleLine = true,
        modifier = modifier.fillMaxWidth(),
    )
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
fun MarketsScreen(nav: NavHostController, onBack: (() -> Unit)?) {
    val c = LocalContainer.current
    val session by c.session.state.collectAsStateWithLifecycle()
    val me = session?.user ?: return
    var q by rememberSaveable { mutableStateOf("") }
    var showMap by rememberSaveable { mutableStateOf(false) }
    var mineOnly by rememberSaveable { mutableStateOf(false) }
    val all by remember(q) { c.db.markets().observeActive(q.trim()) }.collectAsStateWithLifecycle(emptyList())
    val markets = if (mineOnly) all.filter { it.responsibleEmployeeId == me.id || it.createdById == me.id } else all

    ScreenFrame(
        title = stringResource(R.string.nav_markets),
        onBack = onBack,
        fab = {
            if (Perms.createMarkets(me.role)) {
                FloatingActionButton(onClick = { nav.navigate(Routes.MARKET_NEW) }) {
                    Icon(Icons.Filled.Add, contentDescription = stringResource(R.string.market_new))
                }
            }
        },
        fullWidth = showMap,
    ) {
        Column(Modifier.fillMaxSize()) {
            Column(Modifier.padding(horizontal = 16.dp, vertical = 8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                SearchField(q, { q = it })
                FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    FilterChip(selected = !showMap, onClick = { showMap = false }, label = { Text(stringResource(R.string.view_list)) })
                    FilterChip(selected = showMap, onClick = { showMap = true }, label = { Text(stringResource(R.string.view_map)) })
                    if (me.role == Perms.EMPLOYEE) {
                        FilterChip(selected = mineOnly, onClick = { mineOnly = !mineOnly }, label = { Text(stringResource(R.string.markets_mine)) })
                    }
                }
            }
            if (showMap) {
                val missing = markets.count { it.lat == null || it.lng == null }
                if (missing > 0) {
                    Text(
                        pluralStringResource(R.plurals.markets_without_location, missing, missing),
                        style = MaterialTheme.typography.bodySmall,
                        modifier = Modifier.padding(horizontal = 16.dp),
                    )
                }
                MarketsMap(markets, onMarketClick = { nav.navigate(Routes.market(it)) }, modifier = Modifier.fillMaxSize().padding(top = 8.dp))
            } else if (markets.isEmpty()) {
                EmptyState(stringResource(R.string.markets_empty))
            } else {
                LazyColumn(contentPadding = PaddingValues(bottom = 88.dp)) {
                    items(markets, key = { it.id }) { m ->
                        MarketRow(m) { nav.navigate(Routes.market(m.id)) }
                        HorizontalDivider()
                    }
                }
            }
        }
    }
}

@Composable
private fun MarketRow(m: MarketEntity, onClick: () -> Unit) {
    ListItem(
        headlineContent = { Text(m.name) },
        supportingContent = {
            val place = listOfNotNull(m.municipality, m.wilaya).filter { it.isNotBlank() }.joinToString(", ")
            val line = listOfNotNull(place.ifBlank { null }, m.phone?.ifBlank { null }).joinToString(" · ")
            if (line.isNotEmpty()) Text(line)
        },
        trailingContent = { if (m.localOnly) NotSyncedBadge() },
        modifier = Modifier.clickable(onClick = onClick),
    )
}

private fun openIntent(context: android.content.Context, intent: Intent) {
    try {
        context.startActivity(intent)
    } catch (_: ActivityNotFoundException) {
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
fun MarketDetailScreen(nav: NavHostController, id: String, onBack: () -> Unit) {
    val c = LocalContainer.current
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val session by c.session.state.collectAsStateWithLifecycle()
    val me = session?.user ?: return
    val market by remember(id) { c.db.markets().observe(id) }.collectAsStateWithLifecycle(null)
    val notes by remember(id) { c.db.notes().observeForMarket(id) }.collectAsStateWithLifecycle(emptyList())
    val orders by remember(id) { c.db.orders().observeForMarket(id) }.collectAsStateWithLifecycle(emptyList())
    val visits by remember(id) { c.db.visits().observeForMarket(id) }.collectAsStateWithLifecycle(emptyList())
    val openVisit by remember(me.id) { c.db.visits().observeOpen(me.id) }.collectAsStateWithLifecycle(null)
    var noteText by rememberSaveable { mutableStateOf("") }
    var error by remember { mutableStateOf<String?>(null) }
    var busy by remember { mutableStateOf(false) }

    fun doCheckIn() {
        scope.launch {
            busy = true
            error = null
            try {
                val loc = c.location.currentLocation(timeoutMs = 8_000)
                c.repo.checkIn(id, loc?.latitude, loc?.longitude)
            } catch (e: Exception) {
                error = ErrorTexts.of(context, e)
            } finally {
                busy = false
            }
        }
    }

    // Coordinates make a check-in more useful but are not required: refusing still checks in.
    val permissionLauncher = rememberLauncherForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { doCheckIn() }

    val m = market
    ScreenFrame(title = m?.name ?: stringResource(R.string.market), onBack = onBack) {
        if (m == null) {
            EmptyState(stringResource(R.string.err_not_found))
            return@ScreenFrame
        }
        LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            item {
                SectionCard {
                    if (m.localOnly) NotSyncedBadge()
                    LabeledValue(stringResource(R.string.market_owner), m.ownerName)
                    LabeledValue(stringResource(R.string.market_phone), m.phone)
                    LabeledValue(stringResource(R.string.market_address), m.address)
                    LabeledValue(stringResource(R.string.market_place), listOfNotNull(m.municipality, m.wilaya).filter { it.isNotBlank() }.joinToString(", "))
                    if (!m.isActive) Badge(stringResource(R.string.market_archived), MaterialTheme.colorScheme.outline)
                    FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        if (!m.phone.isNullOrBlank()) {
                            OutlinedButton(onClick = { openIntent(context, Intent(Intent.ACTION_DIAL, Uri.parse("tel:" + m.phone.filter { it.isDigit() || it == '+' }))) }) {
                                Text(stringResource(R.string.market_call))
                            }
                        }
                        if (m.lat != null && m.lng != null) {
                            OutlinedButton(onClick = {
                                val label = Uri.encode(m.name)
                                val uri = String.format(Locale.ROOT, "geo:%f,%f?q=%f,%f(%s)", m.lat, m.lng, m.lat, m.lng, label)
                                openIntent(context, Intent(Intent.ACTION_VIEW, Uri.parse(uri)))
                            }) { Text(stringResource(R.string.market_directions)) }
                        }
                    }
                }
            }
            item {
                error?.let { ErrorBanner(it) }
            }
            item {
                FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    if (Perms.checkIn(me.role) && m.isActive) {
                        val ov = openVisit
                        when {
                            ov == null -> Button(onClick = {
                                if (c.location.hasPermission()) doCheckIn()
                                else permissionLauncher.launch(arrayOf(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION))
                            }, enabled = !busy) { Text(stringResource(R.string.visit_checkin)) }
                            ov.marketId == id -> Button(onClick = { nav.navigate(Routes.VISITS) }) { Text(stringResource(R.string.visit_checkout)) }
                            else -> InfoBanner(stringResource(R.string.visit_open_elsewhere, ov.marketName ?: "—"))
                        }
                    }
                    if (Perms.createOrders(me.role) && m.isActive) {
                        OutlinedButton(onClick = { nav.navigate(Routes.newOrder(id)) }) { Text(stringResource(R.string.order_new)) }
                    }
                }
            }
            if (Perms.writeNotes(me.role) || notes.isNotEmpty()) {
                item {
                    SectionCard(stringResource(R.string.market_notes)) {
                        if (Perms.writeNotes(me.role)) {
                            TextInput(noteText, { if (it.length <= 4000) noteText = it }, stringResource(R.string.note_add), singleLine = false, minLines = 2)
                            Button(onClick = {
                                scope.launch {
                                    try {
                                        c.repo.addNote(id, noteText)
                                        noteText = ""
                                    } catch (e: Exception) {
                                        error = ErrorTexts.of(context, e)
                                    }
                                }
                            }, enabled = noteText.isNotBlank()) { Text(stringResource(R.string.save)) }
                        }
                        if (notes.isEmpty()) Text(stringResource(R.string.notes_empty), style = MaterialTheme.typography.bodySmall)
                        for (n in notes) {
                            HorizontalDivider()
                            Row(verticalAlignment = Alignment.CenterVertically) {
                                Text(
                                    "${n.authorName ?: "—"} · ${Time.dateTime(n.createdAt)}",
                                    style = MaterialTheme.typography.labelMedium,
                                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                                    modifier = Modifier.weight(1f),
                                )
                                if (n.localOnly) NotSyncedBadge()
                            }
                            Text(n.content, style = MaterialTheme.typography.bodyMedium)
                        }
                    }
                }
            }
            if (orders.isNotEmpty()) {
                item {
                    SectionCard(stringResource(R.string.market_recent_orders)) {
                        for (o in orders) {
                            Row(Modifier.fillMaxWidth().clickable { nav.navigate(Routes.order(o.id)) }.padding(vertical = 6.dp), verticalAlignment = Alignment.CenterVertically) {
                                Column(Modifier.weight(1f)) {
                                    Text(o.orderNumber ?: stringResource(R.string.order_not_numbered), style = MaterialTheme.typography.bodyLarge)
                                    Text("${Time.date(o.createdAt)} · ${money(o.totalCentimes)}", style = MaterialTheme.typography.bodySmall)
                                }
                                Badge(orderStatusLabel(o.status), orderStatusColor(o.status))
                            }
                        }
                    }
                }
            }
            if (Perms.readVisits(me.role) && visits.isNotEmpty()) {
                item {
                    SectionCard(stringResource(R.string.market_recent_visits)) {
                        for (v in visits) {
                            Column(Modifier.padding(vertical = 4.dp)) {
                                Text("${Time.dateTime(v.checkInAt)} · ${v.employeeName ?: "—"}", style = MaterialTheme.typography.bodyMedium)
                                Text("${visitStatusLabel(v.status)} · ${visitResultLabel(v.result)}", style = MaterialTheme.typography.bodySmall)
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
fun MarketFormScreen(nav: NavHostController, onBack: () -> Unit) {
    val c = LocalContainer.current
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val session by c.session.state.collectAsStateWithLifecycle()
    val me = session?.user ?: return
    var name by rememberSaveable { mutableStateOf("") }
    var owner by rememberSaveable { mutableStateOf("") }
    var phone by rememberSaveable { mutableStateOf("") }
    var address by rememberSaveable { mutableStateOf("") }
    var wilaya by rememberSaveable { mutableStateOf("") }
    var municipality by rememberSaveable { mutableStateOf("") }
    var lat by rememberSaveable { mutableStateOf<Double?>(null) }
    var lng by rememberSaveable { mutableStateOf<Double?>(null) }
    var assignToMe by rememberSaveable { mutableStateOf(true) }
    var error by remember { mutableStateOf<String?>(null) }
    var locating by remember { mutableStateOf(false) }
    var duplicates by remember { mutableStateOf<List<MarketEntity>>(emptyList()) }
    var busy by remember { mutableStateOf(false) }

    fun input() = MarketInput(
        name = name, ownerName = owner, phone = phone, address = address, wilaya = wilaya, municipality = municipality,
        lat = lat, lng = lng, responsibleEmployeeId = if (me.role == Perms.EMPLOYEE && assignToMe) me.id else null,
    )

    fun create(confirmDuplicate: Boolean) {
        scope.launch {
            busy = true
            try {
                val id = c.repo.createMarket(input(), confirmDuplicate)
                nav.popBackStack()
                nav.navigate(Routes.market(id))
            } catch (e: Exception) {
                error = ErrorTexts.of(context, e)
            } finally {
                busy = false
            }
        }
    }

    fun locate() {
        scope.launch {
            locating = true
            val loc = c.location.currentLocation()
            locating = false
            if (loc == null) {
                error = context.getString(R.string.location_unavailable)
            } else {
                lat = loc.latitude
                lng = loc.longitude
            }
        }
    }

    val launcher = rememberLauncherForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { r ->
        if (r.values.any { it }) locate() else error = context.getString(R.string.err_location_permission)
    }

    ScreenFrame(stringResource(R.string.market_new), onBack = onBack) {
        FormColumn {
            TextInput(name, { if (it.length <= 120) name = it }, stringResource(R.string.market_name) + " *",
                error = if (name.isNotEmpty() && name.trim().length < 2) stringResource(R.string.err_name_too_short) else null)
            TextInput(owner, { if (it.length <= 120) owner = it }, stringResource(R.string.market_owner))
            TextInput(phone, { if (it.length <= 32) phone = it }, stringResource(R.string.market_phone), keyboardType = KeyboardType.Phone)
            TextInput(address, { if (it.length <= 300) address = it }, stringResource(R.string.market_address))
            TextInput(municipality, { if (it.length <= 80) municipality = it }, stringResource(R.string.market_municipality))
            TextInput(wilaya, { if (it.length <= 80) wilaya = it }, stringResource(R.string.market_wilaya))

            Text(stringResource(R.string.market_location), style = MaterialTheme.typography.titleMedium)
            Text(stringResource(R.string.market_location_hint), style = MaterialTheme.typography.bodySmall)
            LocationPickerMap(lat, lng, onPick = { a, b -> lat = a; lng = b }, modifier = Modifier.fillMaxWidth().height(280.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                OutlinedButton(onClick = {
                    if (c.location.hasPermission()) locate()
                    else launcher.launch(arrayOf(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION))
                }, enabled = !locating) { Text(stringResource(if (locating) R.string.locating else R.string.use_my_location)) }
                if (lat != null) TextButton(onClick = { lat = null; lng = null }) { Text(stringResource(R.string.clear)) }
            }
            if (lat != null && lng != null) {
                Text(String.format(Locale.ROOT, "%.6f, %.6f", lat, lng), style = MaterialTheme.typography.bodySmall)
            }
            if (me.role == Perms.EMPLOYEE) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Checkbox(checked = assignToMe, onCheckedChange = { assignToMe = it })
                    Text(stringResource(R.string.market_assign_to_me))
                }
            }
            InfoBanner(stringResource(R.string.offline_saved_hint))
            error?.let { ErrorBanner(it) }
            Button(
                onClick = {
                    error = null
                    scope.launch {
                        val similar = c.repo.similarMarkets(input())
                        if (similar.isNotEmpty()) duplicates = similar else create(confirmDuplicate = false)
                    }
                },
                enabled = name.trim().length >= 2 && !busy,
                modifier = Modifier.fillMaxWidth(),
            ) { Text(stringResource(R.string.save)) }
            Spacer(Modifier.height(24.dp))
        }
    }

    if (duplicates.isNotEmpty()) {
        ConfirmDialog(
            title = stringResource(R.string.duplicate_title),
            text = stringResource(R.string.duplicate_text),
            confirmLabel = stringResource(R.string.create_anyway),
            onConfirm = {
                duplicates = emptyList()
                create(confirmDuplicate = true)
            },
            onDismiss = { duplicates = emptyList() },
            extra = {
                for (d in duplicates.take(5)) {
                    Text(
                        "• ${d.name}" + listOfNotNull(d.municipality, d.phone).filter { it.isNotBlank() }.joinToString(", ", prefix = " — ").takeIf { d.municipality != null || d.phone != null }.orEmpty(),
                        style = MaterialTheme.typography.bodyMedium,
                        modifier = Modifier.clickable {
                            duplicates = emptyList()
                            nav.navigate(Routes.market(d.id))
                        },
                    )
                }
            },
        )
    }
}
