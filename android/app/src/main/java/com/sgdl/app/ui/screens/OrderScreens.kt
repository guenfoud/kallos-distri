package com.sgdl.app.ui.screens

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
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
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.Close
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.FilterChip
import androidx.compose.material3.FloatingActionButton
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.ListItem
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.navigation.NavHostController
import com.sgdl.app.R
import com.sgdl.app.core.MoneyMath
import com.sgdl.app.core.Perms
import com.sgdl.app.core.Time
import com.sgdl.app.data.db.MarketEntity
import com.sgdl.app.data.db.OrderEntity
import com.sgdl.app.data.db.ProductEntity
import com.sgdl.app.data.repo.DraftLine
import com.sgdl.app.data.repo.OrderDraft
import com.sgdl.app.sync.SyncEngine
import com.sgdl.app.ui.LocalContainer
import com.sgdl.app.ui.Routes
import com.sgdl.app.ui.common.Badge
import com.sgdl.app.ui.common.ConfirmDialog
import com.sgdl.app.ui.common.DISCOUNT_TYPES
import com.sgdl.app.ui.common.EmptyState
import com.sgdl.app.ui.common.ErrorBanner
import com.sgdl.app.ui.common.ErrorTexts
import com.sgdl.app.ui.common.FormColumn
import com.sgdl.app.ui.common.InfoBanner
import com.sgdl.app.ui.common.LabeledValue
import com.sgdl.app.ui.common.LoadingBox
import com.sgdl.app.ui.common.MoneyText
import com.sgdl.app.ui.common.ORDER_PAYMENT_METHODS
import com.sgdl.app.ui.common.ORDER_STATUSES
import com.sgdl.app.ui.common.OptionField
import com.sgdl.app.ui.common.ScreenFrame
import com.sgdl.app.ui.common.SectionCard
import com.sgdl.app.ui.common.TextInput
import com.sgdl.app.ui.common.discountTypeLabel
import com.sgdl.app.ui.common.errorText
import com.sgdl.app.ui.common.money
import com.sgdl.app.ui.common.orderPaymentLabel
import com.sgdl.app.ui.common.orderStatusColor
import com.sgdl.app.ui.common.orderStatusLabel
import com.sgdl.app.ui.common.paymentMethodLabel
import com.sgdl.app.ui.theme.StatusColors
import kotlinx.coroutines.launch

@Composable
fun OrdersScreen(nav: NavHostController, onBack: (() -> Unit)?) {
    val c = LocalContainer.current
    val session by c.session.state.collectAsStateWithLifecycle()
    val me = session?.user ?: return
    var status by rememberSaveable { mutableStateOf("") }
    var q by rememberSaveable { mutableStateOf("") }
    val orders by remember(status, q) { c.db.orders().observeList(status, q.trim()) }.collectAsStateWithLifecycle(emptyList())
    val queued by c.db.sync().observeQueuedEntityIds().collectAsStateWithLifecycle(emptyList())
    val queuedSet = queued.toSet()

    ScreenFrame(
        title = stringResource(R.string.nav_orders),
        onBack = onBack,
        fab = {
            if (Perms.createOrders(me.role)) {
                FloatingActionButton(onClick = { nav.navigate(Routes.newOrder()) }) {
                    Icon(Icons.Filled.Add, contentDescription = stringResource(R.string.order_new))
                }
            }
        },
    ) {
        Column(Modifier.fillMaxSize()) {
            Column(Modifier.padding(horizontal = 16.dp, vertical = 8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                SearchField(q, { q = it })
                Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    FilterChip(selected = status == "", onClick = { status = "" }, label = { Text(stringResource(R.string.filter_all)) })
                    for (s in ORDER_STATUSES) {
                        FilterChip(selected = status == s, onClick = { status = s }, label = { Text(orderStatusLabel(s)) })
                    }
                }
                if (me.role == Perms.STOCKER) InfoBanner(stringResource(R.string.orders_process_on_web))
            }
            if (orders.isEmpty()) {
                EmptyState(stringResource(R.string.orders_empty))
            } else {
                LazyColumn(contentPadding = PaddingValues(bottom = 88.dp)) {
                    items(orders, key = { it.id }) { o ->
                        OrderRow(o, waiting = o.id in queuedSet) { nav.navigate(Routes.order(o.id)) }
                        HorizontalDivider()
                    }
                }
            }
        }
    }
}

@Composable
private fun OrderRow(o: OrderEntity, waiting: Boolean, onClick: () -> Unit) {
    ListItem(
        headlineContent = { Text(o.marketName ?: "—") },
        overlineContent = { Text(o.orderNumber ?: stringResource(R.string.order_not_numbered)) },
        supportingContent = {
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                Text(Time.dateTime(o.createdAt))
                if (waiting) Badge(stringResource(R.string.badge_waiting_sync), StatusColors.warning)
            }
        },
        trailingContent = {
            Column(horizontalAlignment = Alignment.End, verticalArrangement = Arrangement.spacedBy(4.dp)) {
                Text(money(o.totalCentimes), style = MaterialTheme.typography.bodyLarge, fontWeight = FontWeight.SemiBold)
                Badge(orderStatusLabel(o.status), orderStatusColor(o.status))
            }
        },
        modifier = Modifier.clickable(onClick = onClick),
    )
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
fun OrderDetailScreen(nav: NavHostController, id: String, onBack: () -> Unit) {
    val c = LocalContainer.current
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val session by c.session.state.collectAsStateWithLifecycle()
    val me = session?.user ?: return
    val order by remember(id) { c.db.orders().observe(id) }.collectAsStateWithLifecycle(null)
    val problems by c.db.sync().observeProblems().collectAsStateWithLifecycle(emptyList())
    val pending by c.db.sync().observePending().collectAsStateWithLifecycle(emptyList())
    var cancelling by remember { mutableStateOf(false) }
    var cancelReason by rememberSaveable { mutableStateOf("") }
    var error by remember { mutableStateOf<String?>(null) }

    val o = order
    ScreenFrame(title = o?.orderNumber ?: stringResource(R.string.order), onBack = onBack) {
        if (o == null) {
            EmptyState(stringResource(R.string.err_not_found))
            return@ScreenFrame
        }
        val lines = remember(o.itemsJson) { c.repo.linesOf(o) }
        val payments by remember(o.invoiceId) { c.db.payments().observeForInvoice(o.invoiceId ?: "-") }.collectAsStateWithLifecycle(emptyList())
        val paid = payments.sumOf { it.amountCentimes }
        val balance = o.totalCentimes - paid
        val myProblems = problems.filter { it.entityId == o.id }
        val waiting = pending.any { it.entityId == o.id }
        val canEdit = Perms.editOrder(me.role, me.id, o.employeeId) && o.status in Perms.EDITABLE_ORDER_STATUSES && myProblems.isEmpty()

        LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            item {
                SectionCard {
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                        Badge(orderStatusLabel(o.status), orderStatusColor(o.status))
                        if (waiting) Badge(stringResource(R.string.badge_waiting_sync), StatusColors.warning)
                        if (o.localOnly) NotSyncedBadge()
                    }
                    Text(o.marketName ?: "—", style = MaterialTheme.typography.titleLarge, modifier = Modifier.clickable { nav.navigate(Routes.market(o.marketId)) })
                    LabeledValue(stringResource(R.string.order_employee), o.employeeName)
                    LabeledValue(stringResource(R.string.order_created), Time.dateTime(o.createdAt))
                    LabeledValue(stringResource(R.string.order_payment_method), orderPaymentLabel(o.paymentMethod))
                    LabeledValue(stringResource(R.string.order_invoice), o.invoiceNumber)
                    o.deliveredAt?.let { LabeledValue(stringResource(R.string.order_delivered_at), Time.dateTime(it)) }
                    LabeledValue(stringResource(R.string.order_notes), o.notes)
                    if (o.status == "rejected" && !o.rejectionNote.isNullOrBlank()) ErrorBanner(stringResource(R.string.order_rejection_note, o.rejectionNote))
                    LabeledValue(stringResource(R.string.order_cancel_reason), o.cancelReason)
                }
            }
            if (myProblems.isNotEmpty()) {
                item {
                    ErrorBanner(
                        stringResource(R.string.order_has_sync_problem, errorText(myProblems.first().errorCode, myProblems.first().errorMessage)),
                        action = { TextButton(onClick = { nav.navigate(Routes.SYNC) }) { Text(stringResource(R.string.open)) } },
                    )
                }
            }
            item {
                SectionCard(stringResource(R.string.order_lines)) {
                    for (l in lines) {
                        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                            Column(Modifier.weight(1f)) {
                                Text(l.productName, style = MaterialTheme.typography.bodyLarge)
                                Text("${l.qty} × ${money(l.unitPriceCentimes)}", style = MaterialTheme.typography.bodySmall)
                            }
                            Text(money(l.lineTotalCentimes))
                        }
                    }
                    HorizontalDivider()
                    TotalsBlock(o.subtotalCentimes, o.discountCentimes, o.totalCentimes, o.discountType, o.discountValue)
                    if (o.localOnly) Text(stringResource(R.string.order_prices_estimate), style = MaterialTheme.typography.bodySmall)
                }
            }
            if (Perms.readPayments(me.role) && o.invoiceId != null) {
                item {
                    SectionCard(stringResource(R.string.payments)) {
                        for (p in payments) {
                            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                                Column(Modifier.weight(1f)) {
                                    Text("${Time.dateTime(p.paidAt)} · ${paymentMethodLabel(p.method)}", style = MaterialTheme.typography.bodyMedium)
                                    if (!p.note.isNullOrBlank()) Text(p.note, style = MaterialTheme.typography.bodySmall)
                                }
                                if (p.localOnly) NotSyncedBadge()
                                Spacer(Modifier.width(8.dp))
                                Text(money(p.amountCentimes))
                            }
                        }
                        if (payments.isEmpty()) Text(stringResource(R.string.payments_none), style = MaterialTheme.typography.bodySmall)
                        HorizontalDivider()
                        Row { Text(stringResource(R.string.paid), Modifier.weight(1f)); MoneyText(paid) }
                        Row {
                            Text(stringResource(R.string.balance), Modifier.weight(1f), fontWeight = FontWeight.SemiBold)
                            MoneyText(balance, color = if (balance > 0) MaterialTheme.colorScheme.error else StatusColors.success)
                        }
                    }
                }
            }
            item { error?.let { ErrorBanner(it) } }
            item {
                FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    if (Perms.recordPayments(me.role) && o.status in Perms.PAYABLE_ORDER_STATUSES && o.invoiceId != null && balance > 0) {
                        Button(onClick = { nav.navigate(Routes.payOrder(o.id)) }) { Text(stringResource(R.string.payment_record)) }
                    }
                    if (canEdit) {
                        OutlinedButton(onClick = { nav.navigate(Routes.editOrder(o.id)) }) { Text(stringResource(R.string.edit)) }
                    }
                    if (o.status == "rejected" && Perms.resubmitOrder(me.role, me.id, o.employeeId) && myProblems.isEmpty()) {
                        Button(onClick = {
                            scope.launch {
                                try {
                                    c.repo.resubmitOrder(o.id)
                                } catch (e: Exception) {
                                    error = ErrorTexts.of(context, e)
                                }
                            }
                        }) { Text(stringResource(R.string.order_resubmit)) }
                    }
                    if (Perms.cancelOrder(me.role, me.id, o.employeeId) && o.status in Perms.EDITABLE_ORDER_STATUSES && myProblems.isEmpty()) {
                        OutlinedButton(onClick = { cancelling = true }) { Text(stringResource(R.string.order_cancel)) }
                    }
                    if (Perms.createOrders(me.role) && !o.localOnly) {
                        OutlinedButton(onClick = { nav.navigate(Routes.newOrder(o.marketId, from = o.id)) }) { Text(stringResource(R.string.order_reorder)) }
                    }
                }
            }
        }
    }

    if (cancelling) {
        ConfirmDialog(
            title = stringResource(R.string.order_cancel),
            text = stringResource(R.string.order_cancel_text),
            confirmLabel = stringResource(R.string.order_cancel),
            onConfirm = {
                cancelling = false
                scope.launch {
                    try {
                        c.repo.cancelOrder(id, cancelReason)
                    } catch (e: Exception) {
                        error = ErrorTexts.of(context, e)
                    }
                }
            },
            onDismiss = { cancelling = false },
            extra = { TextInput(cancelReason, { if (it.length <= 1000) cancelReason = it }, stringResource(R.string.reason)) },
        )
    }
}

@Composable
fun TotalsBlock(subtotal: Long, discount: Long, total: Long, discountType: String, discountValue: Long) {
    Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Row { Text(stringResource(R.string.subtotal), Modifier.weight(1f)); MoneyText(subtotal) }
        if (discount > 0 || discountType != "none") {
            val label = if (discountType == "percent") "${stringResource(R.string.discount)} (${MoneyMath.formatPercentBp(discountValue)})" else stringResource(R.string.discount)
            Row { Text(label, Modifier.weight(1f)); Text("− " + money(discount)) }
        }
        Row {
            Text(stringResource(R.string.total), Modifier.weight(1f), style = MaterialTheme.typography.titleMedium)
            MoneyText(total, style = MaterialTheme.typography.titleMedium)
        }
    }
}

/** A line being edited; the price is what the order will (most likely) get. */
private data class EditLine(val productId: String, val name: String, val qty: Long, val unitPriceCentimes: Long)

@Composable
fun OrderFormScreen(nav: NavHostController, orderId: String?, presetMarketId: String?, fromOrderId: String?, onBack: () -> Unit) {
    val c = LocalContainer.current
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val editing = orderId != null

    var loaded by remember { mutableStateOf(false) }
    var marketId by rememberSaveable { mutableStateOf(presetMarketId) }
    var marketName by remember { mutableStateOf<String?>(null) }
    var paymentMethod by rememberSaveable { mutableStateOf("cash_on_delivery") }
    var discountType by rememberSaveable { mutableStateOf("none") }
    var discountInput by rememberSaveable { mutableStateOf("") }
    var notes by rememberSaveable { mutableStateOf("") }
    var basedOnVersion by remember { mutableIntStateOf(0) }
    val lines = remember { mutableStateListOf<EditLine>() }
    var prices by remember { mutableStateOf<Map<String, Long>>(emptyMap()) }
    var dirty by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    var conflict by remember { mutableStateOf(false) }
    var pickMarket by remember { mutableStateOf(false) }
    var pickProduct by remember { mutableStateOf(false) }
    var confirmLeave by remember { mutableStateOf(false) }
    var busy by remember { mutableStateOf(false) }

    fun priceFor(productId: String, base: Long): Long = prices[productId] ?: base

    suspend fun load() {
        lines.clear()
        if (orderId != null) {
            val o = c.db.orders().get(orderId)
            if (o == null) {
                error = context.getString(R.string.err_not_found)
            } else {
                marketId = o.marketId
                marketName = o.marketName
                paymentMethod = o.paymentMethod
                discountType = o.discountType
                discountInput = when (o.discountType) {
                    "fixed" -> MoneyMath.centimesToInput(o.discountValue)
                    "percent" -> MoneyMath.formatPercentBp(o.discountValue).removeSuffix(" %")
                    else -> ""
                }
                notes = o.notes.orEmpty()
                basedOnVersion = o.version
                // Lines already on the order keep the price they were ordered at.
                c.repo.linesOf(o).forEach { lines.add(EditLine(it.productId, it.productName, it.qty, it.unitPriceCentimes)) }
                if (!Perms.EDITABLE_ORDER_STATUSES.contains(o.status)) error = context.getString(R.string.err_order_not_editable)
            }
        } else if (fromOrderId != null) {
            val src = c.db.orders().get(fromOrderId)
            if (src != null) {
                marketId = src.marketId
                paymentMethod = src.paymentMethod
                val srcLines = c.repo.linesOf(src)
                val products = c.db.products().byIds(srcLines.map { it.productId }).associateBy { it.id }
                prices = c.repo.effectivePrices(src.marketId)
                var skipped = 0
                for (l in srcLines) {
                    val p = products[l.productId]
                    if (p == null || !p.isActive) {
                        skipped++
                        continue
                    }
                    lines.add(EditLine(p.id, p.name, l.qty, priceFor(p.id, p.basePriceCentimes)))
                }
                if (skipped > 0) error = context.resources.getQuantityString(R.plurals.reorder_skipped, skipped, skipped)
                dirty = true
            }
        }
        marketId?.let { mid ->
            prices = c.repo.effectivePrices(mid)
            if (marketName == null) marketName = c.db.markets().get(mid)?.name
        }
        loaded = true
    }

    LaunchedEffect(orderId, fromOrderId) { load() }

    val discountValue: Long? = when (discountType) {
        "fixed" -> if (discountInput.isBlank()) null else MoneyMath.parseDA(discountInput)
        "percent" -> if (discountInput.isBlank()) null else MoneyMath.parsePercentBp(discountInput)
        else -> 0L
    }
    // No composable calls inside try/catch (Compose forbids it): keep the code, map it after.
    var totalsErrorCode: String? = null
    val totals: MoneyMath.Totals? = if (discountValue == null && discountType != "none") {
        if (discountInput.isNotBlank()) totalsErrorCode = "INVALID_DISCOUNT"
        null
    } else {
        try {
            MoneyMath.orderTotals(lines.map { MoneyMath.Line(it.qty, it.unitPriceCentimes) }, discountType, discountValue ?: 0)
        } catch (e: MoneyMath.MoneyException) {
            totalsErrorCode = e.code
            null
        }
    }
    val totalsError: String? = totalsErrorCode?.let { errorText(it) }
    val canSave = loaded && marketId != null && lines.isNotEmpty() && totals != null && !busy &&
        (discountType == "none" || discountValue != null) && !(editing && error != null && !conflict)

    fun leave() {
        if (dirty) confirmLeave = true else onBack()
    }
    BackHandler(enabled = dirty) { confirmLeave = true }

    fun save() {
        val mid = marketId ?: return
        val draft = OrderDraft(
            marketId = mid, paymentMethod = paymentMethod, discountType = discountType, discountValue = discountValue ?: 0,
            lines = lines.map { DraftLine(it.productId, it.name, it.qty, it.unitPriceCentimes) }, notes = notes,
        )
        scope.launch {
            busy = true
            error = null
            try {
                if (orderId == null) {
                    val id = c.repo.createOrder(draft)
                    dirty = false
                    nav.popBackStack()
                    nav.navigate(Routes.order(id))
                } else {
                    c.repo.updateOrder(orderId, basedOnVersion, draft)
                    dirty = false
                    onBack()
                }
            } catch (e: Exception) {
                if (e is com.sgdl.app.data.repo.LocalRuleException && e.code == "VERSION_CONFLICT") conflict = true
                error = ErrorTexts.of(context, e)
            } finally {
                busy = false
            }
        }
    }

    ScreenFrame(stringResource(if (editing) R.string.order_edit else R.string.order_new), onBack = { leave() }) {
        if (!loaded) {
            LoadingBox()
            return@ScreenFrame
        }
        FormColumn {
            // Market: fixed once the order exists (the server keeps an order's market).
            OutlinedTextField(
                value = marketName ?: "",
                onValueChange = {},
                readOnly = true,
                label = { Text(stringResource(R.string.market) + " *") },
                trailingIcon = { if (!editing) TextButton(onClick = { pickMarket = true }) { Text(stringResource(R.string.choose)) } },
                modifier = Modifier.fillMaxWidth().clickable(enabled = !editing) { pickMarket = true },
            )
            Text(stringResource(R.string.order_lines), style = MaterialTheme.typography.titleMedium)
            if (lines.isEmpty()) Text(stringResource(R.string.order_no_lines), style = MaterialTheme.typography.bodySmall)
            for ((index, l) in lines.withIndex()) {
                LineEditor(
                    line = l,
                    onQty = { q ->
                        lines[index] = l.copy(qty = q)
                        dirty = true
                    },
                    onRemove = {
                        lines.removeAt(index)
                        dirty = true
                    },
                )
            }
            OutlinedButton(onClick = { pickProduct = true }, enabled = marketId != null) {
                Icon(Icons.Filled.Add, contentDescription = null)
                Spacer(Modifier.width(8.dp))
                Text(stringResource(R.string.order_add_product))
            }
            OptionField(stringResource(R.string.order_payment_method), ORDER_PAYMENT_METHODS, paymentMethod, { orderPaymentLabel(it) }, {
                paymentMethod = it
                dirty = true
            })
            OptionField(stringResource(R.string.discount_type), DISCOUNT_TYPES, discountType, { discountTypeLabel(it) }, {
                discountType = it
                discountInput = ""
                dirty = true
            })
            if (discountType != "none") {
                TextInput(
                    discountInput,
                    {
                        discountInput = it
                        dirty = true
                    },
                    stringResource(if (discountType == "fixed") R.string.discount_amount_da else R.string.discount_percent_value),
                    keyboardType = KeyboardType.Decimal,
                    error = totalsError,
                )
            }
            TextInput(notes, { if (it.length <= 1000) { notes = it; dirty = true } }, stringResource(R.string.order_notes), singleLine = false, minLines = 2)
            if (totals != null) {
                SectionCard { TotalsBlock(totals.subtotalCentimes, totals.discountCentimes, totals.totalCentimes, discountType, discountValue ?: 0) }
                Text(stringResource(R.string.order_prices_note), style = MaterialTheme.typography.bodySmall)
            } else if (totalsError != null && discountType == "none") {
                ErrorBanner(totalsError)
            }
            if (conflict) {
                ErrorBanner(stringResource(R.string.err_version_conflict), action = {
                    TextButton(onClick = {
                        scope.launch {
                            conflict = false
                            error = null
                            dirty = false
                            loaded = false
                            load()
                        }
                    }) { Text(stringResource(R.string.refresh)) }
                })
            } else {
                error?.let { ErrorBanner(it) }
            }
            InfoBanner(stringResource(R.string.offline_saved_hint))
            Button(onClick = { save() }, enabled = canSave, modifier = Modifier.fillMaxWidth()) {
                Text(stringResource(if (editing) R.string.save else R.string.order_submit))
            }
            Spacer(Modifier.height(24.dp))
        }
    }

    if (pickMarket) {
        MarketPickerDialog(onDismiss = { pickMarket = false }, onPick = { m ->
            pickMarket = false
            if (m.id != marketId) {
                marketId = m.id
                marketName = m.name
                dirty = true
                scope.launch {
                    prices = c.repo.effectivePrices(m.id)
                    // New market, new prices for every line (none of them is ordered yet).
                    val base = c.db.products().byIds(lines.map { it.productId }).associateBy { it.id }
                    for (i in lines.indices) {
                        val l = lines[i]
                        lines[i] = l.copy(unitPriceCentimes = prices[l.productId] ?: base[l.productId]?.basePriceCentimes ?: l.unitPriceCentimes)
                    }
                }
            }
        })
    }
    if (pickProduct) {
        ProductPickerDialog(exclude = lines.map { it.productId }.toSet(), onDismiss = { pickProduct = false }, onPick = { p ->
            pickProduct = false
            lines.add(EditLine(p.id, p.name, 1, prices[p.id] ?: p.basePriceCentimes))
            dirty = true
        })
    }
    if (confirmLeave) {
        ConfirmDialog(
            title = stringResource(R.string.unsaved_title),
            text = stringResource(R.string.unsaved_text),
            confirmLabel = stringResource(R.string.discard),
            onConfirm = {
                confirmLeave = false
                dirty = false
                onBack()
            },
            onDismiss = { confirmLeave = false },
        )
    }
}

@Composable
private fun LineEditor(line: EditLine, onQty: (Long) -> Unit, onRemove: () -> Unit) {
    var text by remember(line.productId) { mutableStateOf(line.qty.toString()) }
    LaunchedEffect(line.qty) { if (text.toLongOrNull() != line.qty) text = line.qty.toString() }
    SectionCard {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f)) {
                Text(line.name, style = MaterialTheme.typography.bodyLarge)
                Text(money(line.unitPriceCentimes), style = MaterialTheme.typography.bodySmall)
            }
            IconButton(onClick = onRemove) { Icon(Icons.Filled.Close, contentDescription = stringResource(R.string.remove)) }
        }
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            OutlinedButton(onClick = { if (line.qty > 1) onQty(line.qty - 1) }, enabled = line.qty > 1) { Text("−") }
            OutlinedTextField(
                value = text,
                onValueChange = { v ->
                    val digits = v.filter { it.isDigit() }.take(7)
                    text = digits
                    digits.toLongOrNull()?.takeIf { it in 1..1_000_000 }?.let(onQty)
                },
                singleLine = true,
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                modifier = Modifier.width(110.dp),
                label = { Text(stringResource(R.string.qty)) },
            )
            OutlinedButton(onClick = { if (line.qty < 1_000_000) onQty(line.qty + 1) }) { Text("+") }
            Spacer(Modifier.weight(1f))
            Text(money(line.qty * line.unitPriceCentimes), fontWeight = FontWeight.SemiBold)
        }
    }
}

@Composable
private fun MarketPickerDialog(onDismiss: () -> Unit, onPick: (MarketEntity) -> Unit) {
    val c = LocalContainer.current
    var q by remember { mutableStateOf("") }
    val markets by remember(q) { c.db.markets().observeActive(q.trim()) }.collectAsStateWithLifecycle(emptyList())
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(stringResource(R.string.choose_market)) },
        text = {
            Column {
                SearchField(q, { q = it })
                LazyColumn(Modifier.heightIn(max = 380.dp)) {
                    items(markets, key = { it.id }) { m ->
                        ListItem(
                            headlineContent = { Text(m.name) },
                            supportingContent = { listOfNotNull(m.municipality, m.wilaya).filter { it.isNotBlank() }.joinToString(", ").takeIf { it.isNotEmpty() }?.let { Text(it) } },
                            modifier = Modifier.clickable { onPick(m) },
                        )
                    }
                }
            }
        },
        confirmButton = {},
        dismissButton = { TextButton(onClick = onDismiss) { Text(stringResource(R.string.cancel)) } },
    )
}

@Composable
private fun ProductPickerDialog(exclude: Set<String>, onDismiss: () -> Unit, onPick: (ProductEntity) -> Unit) {
    val c = LocalContainer.current
    var q by remember { mutableStateOf("") }
    val products by remember(q) { c.db.products().observeActive(q.trim()) }.collectAsStateWithLifecycle(emptyList())
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(stringResource(R.string.order_add_product)) },
        text = {
            Column {
                SearchField(q, { q = it })
                LazyColumn(Modifier.heightIn(max = 380.dp)) {
                    items(products.filter { it.id !in exclude }, key = { it.id }) { p ->
                        ListItem(
                            headlineContent = { Text(p.name) },
                            supportingContent = { listOfNotNull(p.brand, p.sizeWeight).filter { it.isNotBlank() }.joinToString(" · ").takeIf { it.isNotEmpty() }?.let { Text(it) } },
                            trailingContent = { Text(money(p.basePriceCentimes)) },
                            modifier = Modifier.clickable { onPick(p) },
                        )
                    }
                }
            }
        },
        confirmButton = {},
        dismissButton = { TextButton(onClick = onDismiss) { Text(stringResource(R.string.cancel)) } },
    )
}
