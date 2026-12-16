package com.sgdl.app.ui.screens

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.Button
import androidx.compose.material3.FilterChip
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.ListItem
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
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
import com.sgdl.app.data.api.InventoryListDto
import com.sgdl.app.data.db.VisitEntity
import com.sgdl.app.data.repo.Cached
import com.sgdl.app.ui.LocalContainer
import com.sgdl.app.ui.Routes
import com.sgdl.app.ui.common.Badge
import com.sgdl.app.ui.common.ConfirmDialog
import com.sgdl.app.ui.common.EmptyState
import com.sgdl.app.ui.common.ErrorBanner
import com.sgdl.app.ui.common.ErrorTexts
import com.sgdl.app.ui.common.InfoBanner
import com.sgdl.app.ui.common.LoadingBox
import com.sgdl.app.ui.common.OptionField
import com.sgdl.app.ui.common.ScreenFrame
import com.sgdl.app.ui.common.SectionCard
import com.sgdl.app.ui.common.TextInput
import com.sgdl.app.ui.common.VISIT_RESULTS
import com.sgdl.app.ui.common.money
import com.sgdl.app.ui.common.visitResultLabel
import com.sgdl.app.ui.common.visitStatusLabel
import kotlinx.coroutines.launch

@Composable
fun VisitsScreen(nav: NavHostController, onBack: (() -> Unit)?) {
    val c = LocalContainer.current
    val session by c.session.state.collectAsStateWithLifecycle()
    val me = session?.user ?: return
    val open by remember(me.id) { c.db.visits().observeOpen(me.id) }.collectAsStateWithLifecycle(null)
    val recent by remember { c.db.visits().observeRecent(100) }.collectAsStateWithLifecycle(emptyList())

    ScreenFrame(stringResource(R.string.nav_visits), onBack = onBack) {
        LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            if (Perms.checkIn(me.role)) {
                item {
                    val v = open
                    if (v == null) {
                        SectionCard(stringResource(R.string.dashboard_current_visit)) {
                            Text(stringResource(R.string.visit_how_to_checkin))
                            OutlinedButton(onClick = { nav.navigate(Routes.MARKETS) }) { Text(stringResource(R.string.nav_markets)) }
                        }
                    } else {
                        OpenVisitCard(v, onOpenMarket = { nav.navigate(Routes.market(v.marketId)) })
                    }
                }
            }
            item { Text(stringResource(R.string.visits_recent), style = MaterialTheme.typography.titleMedium) }
            if (recent.isEmpty()) item { EmptyState(stringResource(R.string.visits_empty)) }
            items(recent, key = { it.id }) { v ->
                ListItem(
                    headlineContent = { Text(v.marketName ?: "—") },
                    supportingContent = {
                        Column {
                            val who = if (me.role != Perms.EMPLOYEE) "${v.employeeName ?: "—"} · " else ""
                            Text(who + Time.dateTime(v.checkInAt) + (v.checkOutAt?.let { " → " + Time.time(it) } ?: ""))
                            Text("${visitStatusLabel(v.status)} · ${visitResultLabel(v.result)}")
                            if (!v.notes.isNullOrBlank()) Text(v.notes, style = MaterialTheme.typography.bodySmall)
                        }
                    },
                    trailingContent = { if (v.localOnly) NotSyncedBadge() },
                    modifier = Modifier.clickable { nav.navigate(Routes.market(v.marketId)) },
                )
                HorizontalDivider()
            }
        }
    }
}

@Composable
private fun OpenVisitCard(v: VisitEntity, onOpenMarket: () -> Unit) {
    val c = LocalContainer.current
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var result by rememberSaveable(v.id) { mutableStateOf("order_placed") }
    var notes by rememberSaveable(v.id) { mutableStateOf("") }
    var cancelling by remember { mutableStateOf(false) }
    var reason by rememberSaveable(v.id) { mutableStateOf("") }
    var error by remember { mutableStateOf<String?>(null) }

    SectionCard(stringResource(R.string.dashboard_current_visit)) {
        Text(v.marketName ?: "—", style = MaterialTheme.typography.titleLarge, modifier = Modifier.clickable(onClick = onOpenMarket))
        Text(stringResource(R.string.visit_started_at, Time.time(v.checkInAt)))
        OptionField(stringResource(R.string.visit_result), VISIT_RESULTS, result, { visitResultLabel(it) }, { result = it })
        TextInput(notes, { if (it.length <= 2000) notes = it }, stringResource(R.string.visit_notes), singleLine = false, minLines = 2)
        error?.let { ErrorBanner(it) }
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Button(onClick = {
                scope.launch {
                    try {
                        c.repo.checkOut(v.id, result, notes)
                    } catch (e: Exception) {
                        error = ErrorTexts.of(context, e)
                    }
                }
            }) { Text(stringResource(R.string.visit_checkout)) }
            OutlinedButton(onClick = { cancelling = true }) { Text(stringResource(R.string.visit_cancel)) }
        }
    }

    if (cancelling) {
        ConfirmDialog(
            title = stringResource(R.string.visit_cancel),
            text = stringResource(R.string.visit_cancel_text),
            confirmLabel = stringResource(R.string.visit_cancel),
            onConfirm = {
                if (reason.isNotBlank()) {
                    cancelling = false
                    scope.launch {
                        try {
                            c.repo.cancelVisit(v.id, reason)
                        } catch (e: Exception) {
                            error = ErrorTexts.of(context, e)
                        }
                    }
                }
            },
            onDismiss = { cancelling = false },
            extra = { TextInput(reason, { if (it.length <= 500) reason = it }, stringResource(R.string.reason) + " *") },
        )
    }
}

@Composable
fun ProductsScreen(onBack: (() -> Unit)?) {
    val c = LocalContainer.current
    var q by rememberSaveable { mutableStateOf("") }
    val products by remember(q) { c.db.products().observeActive(q.trim()) }.collectAsStateWithLifecycle(emptyList())

    ScreenFrame(stringResource(R.string.nav_products), onBack = onBack) {
        Column(Modifier.fillMaxSize()) {
            SearchField(q, { q = it }, Modifier.padding(16.dp))
            if (products.isEmpty()) {
                EmptyState(stringResource(R.string.products_empty))
            } else {
                LazyColumn {
                    items(products, key = { it.id }) { p ->
                        ListItem(
                            headlineContent = { Text(p.name) },
                            supportingContent = {
                                val info = listOfNotNull(p.brand, p.categoryName, p.sizeWeight).filter { it.isNotBlank() }.joinToString(" · ")
                                if (info.isNotEmpty()) Text(info)
                            },
                            trailingContent = {
                                Column(horizontalAlignment = Alignment.End) {
                                    Text(money(p.basePriceCentimes), style = MaterialTheme.typography.bodyLarge)
                                    // Stock is sent by the server only to roles allowed to see it.
                                    if (p.qtyOnHand != null) {
                                        if (p.lowStock == true) {
                                            Badge(stringResource(R.string.stock_low, p.qtyOnHand), MaterialTheme.colorScheme.error)
                                        } else {
                                            Text(stringResource(R.string.stock_qty, p.qtyOnHand), style = MaterialTheme.typography.bodySmall)
                                        }
                                    }
                                }
                            },
                        )
                        HorizontalDivider()
                    }
                }
            }
        }
    }
}

/** Stock per product (CEO, stocker). Online, with the last copy kept for offline reading. */
@Composable
fun InventoryScreen(onBack: (() -> Unit)?) {
    val c = LocalContainer.current
    val context = LocalContext.current
    var data by remember { mutableStateOf<Cached<InventoryListDto>?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    var lowOnly by rememberSaveable { mutableStateOf(false) }
    var q by rememberSaveable { mutableStateOf("") }
    var reload by remember { mutableIntStateOf(0) }

    LaunchedEffect(reload) {
        error = null
        try {
            data = c.online.inventory()
        } catch (e: Exception) {
            error = ErrorTexts.of(context, e)
        }
    }

    ScreenFrame(stringResource(R.string.nav_inventory), onBack = onBack) {
        Column(Modifier.fillMaxSize()) {
            Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                SearchField(q, { q = it })
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                    FilterChip(selected = lowOnly, onClick = { lowOnly = !lowOnly }, label = { Text(stringResource(R.string.inventory_low_only)) })
                    OutlinedButton(onClick = { reload++ }) { Text(stringResource(R.string.refresh)) }
                }
                val d = data
                if (d != null && !d.fresh) InfoBanner(stringResource(R.string.offline_copy, Time.dateTime(d.fetchedAt)))
                error?.let { ErrorBanner(it) }
            }
            val d = data
            when {
                d == null && error == null -> LoadingBox()
                d != null -> {
                    val needle = q.trim().lowercase()
                    val rows = d.value.items.filter { (!lowOnly || it.lowStock) && (needle.isEmpty() || it.name.lowercase().contains(needle) || it.brand?.lowercase()?.contains(needle) == true) }
                    if (rows.isEmpty()) {
                        EmptyState(stringResource(R.string.products_empty))
                    } else {
                        LazyColumn {
                            items(rows, key = { it.productId }) { r ->
                                ListItem(
                                    headlineContent = { Text(r.name) },
                                    supportingContent = {
                                        Column {
                                            val info = listOfNotNull(r.brand, r.category?.name).filter { it.isNotBlank() }.joinToString(" · ")
                                            if (info.isNotEmpty()) Text(info)
                                            r.nearestExpiry?.let { Text(stringResource(R.string.inventory_nearest_expiry, Time.date(it)), style = MaterialTheme.typography.bodySmall) }
                                        }
                                    },
                                    trailingContent = {
                                        Column(horizontalAlignment = Alignment.End) {
                                            Text(r.qtyOnHand.toString(), style = MaterialTheme.typography.titleMedium)
                                            if (r.lowStock) Badge(stringResource(R.string.inventory_low), MaterialTheme.colorScheme.error)
                                            r.lowStockThreshold?.let { Text(stringResource(R.string.inventory_threshold, it), style = MaterialTheme.typography.bodySmall) }
                                        }
                                    },
                                )
                                HorizontalDivider()
                            }
                        }
                    }
                }
            }
        }
    }
}
