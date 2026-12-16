package com.sgdl.app.ui.screens

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.Button
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.ListItem
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableLongStateOf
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
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.navigation.NavHostController
import com.sgdl.app.R
import com.sgdl.app.core.MoneyMath
import com.sgdl.app.core.Time
import com.sgdl.app.data.api.DebtListDto
import com.sgdl.app.data.repo.Cached
import com.sgdl.app.ui.LocalContainer
import com.sgdl.app.ui.Routes
import com.sgdl.app.ui.common.ConfirmDialog
import com.sgdl.app.ui.common.EmptyState
import com.sgdl.app.ui.common.ErrorBanner
import com.sgdl.app.ui.common.ErrorTexts
import com.sgdl.app.ui.common.FormColumn
import com.sgdl.app.ui.common.InfoBanner
import com.sgdl.app.ui.common.LoadingBox
import com.sgdl.app.ui.common.MoneyText
import com.sgdl.app.ui.common.OptionField
import com.sgdl.app.ui.common.PAYMENT_METHODS
import com.sgdl.app.ui.common.ScreenFrame
import com.sgdl.app.ui.common.SectionCard
import com.sgdl.app.ui.common.TextInput
import com.sgdl.app.ui.common.money
import com.sgdl.app.ui.common.paymentMethodLabel
import kotlinx.coroutines.launch

/** Record a payment against an order's invoice (approved, prepared or delivered). */
@Composable
fun PaymentFormScreen(orderId: String, onBack: () -> Unit) {
    val c = LocalContainer.current
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val order by remember(orderId) { c.db.orders().observe(orderId) }.collectAsStateWithLifecycle(null)
    var balance by remember { mutableLongStateOf(-1L) }
    var amount by rememberSaveable { mutableStateOf("") }
    var method by rememberSaveable { mutableStateOf("cash") }
    var note by rememberSaveable { mutableStateOf("") }
    var confirming by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    var busy by remember { mutableStateOf(false) }

    val o = order
    LaunchedEffect(o?.invoiceId, o?.totalCentimes) { if (o != null) balance = c.repo.balanceOf(o) }

    val cents = MoneyMath.parseDA(amount)
    val amountError = when {
        amount.isBlank() -> null
        cents == null || cents <= 0 -> stringResource(R.string.err_invalid_amount)
        balance >= 0 && cents > balance -> stringResource(R.string.err_overpayment)
        else -> null
    }

    ScreenFrame(stringResource(R.string.payment_record), onBack = onBack) {
        if (o == null || balance < 0) {
            LoadingBox()
            return@ScreenFrame
        }
        FormColumn {
            SectionCard {
                Text(o.marketName ?: "—", style = MaterialTheme.typography.titleMedium)
                Text(listOfNotNull(o.orderNumber, o.invoiceNumber).joinToString(" · "), style = MaterialTheme.typography.bodySmall)
                Row { Text(stringResource(R.string.total), Modifier.weight(1f)); MoneyText(o.totalCentimes) }
                Row {
                    Text(stringResource(R.string.balance), Modifier.weight(1f), fontWeight = FontWeight.SemiBold)
                    MoneyText(balance, color = MaterialTheme.colorScheme.error)
                }
            }
            TextInput(amount, { amount = it.take(20) }, stringResource(R.string.amount_da) + " *", keyboardType = KeyboardType.Decimal, error = amountError)
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                TextButton(onClick = { amount = MoneyMath.centimesToInput(balance) }) { Text(stringResource(R.string.payment_full_balance)) }
            }
            OptionField(stringResource(R.string.payment_method), PAYMENT_METHODS, method, { paymentMethodLabel(it) }, { method = it })
            TextInput(note, { if (it.length <= 500) note = it }, stringResource(R.string.payment_note), singleLine = false)
            InfoBanner(stringResource(R.string.offline_saved_hint))
            error?.let { ErrorBanner(it) }
            Button(
                onClick = { confirming = true },
                enabled = cents != null && cents > 0 && amountError == null && !busy,
                modifier = Modifier.fillMaxWidth(),
            ) { Text(stringResource(R.string.payment_record)) }
        }
    }

    if (confirming && cents != null) {
        // A payment is money: say exactly what will be recorded before queuing it.
        ConfirmDialog(
            title = stringResource(R.string.payment_confirm_title),
            text = stringResource(R.string.payment_confirm_text, money(cents), o?.marketName ?: "—"),
            confirmLabel = stringResource(R.string.payment_record),
            onConfirm = {
                confirming = false
                scope.launch {
                    busy = true
                    try {
                        c.repo.recordPayment(orderId, cents, method, note)
                        onBack()
                    } catch (e: Exception) {
                        error = ErrorTexts.of(context, e)
                    } finally {
                        busy = false
                    }
                }
            },
            onDismiss = { confirming = false },
        )
    }
}

@Composable
fun PaymentsScreen(nav: NavHostController, onBack: (() -> Unit)?) {
    val c = LocalContainer.current
    val rows by remember { c.db.payments().observeRecent(200) }.collectAsStateWithLifecycle(emptyList())
    ScreenFrame(stringResource(R.string.payments), onBack = onBack) {
        if (rows.isEmpty()) {
            EmptyState(stringResource(R.string.payments_none))
            return@ScreenFrame
        }
        LazyColumn(Modifier.fillMaxSize()) {
            items(rows, key = { it.id }) { p ->
                ListItem(
                    headlineContent = { Text(p.marketName ?: "—") },
                    overlineContent = { Text(listOfNotNull(p.orderNumber, Time.dateTime(p.paidAt)).joinToString(" · ")) },
                    supportingContent = {
                        Column {
                            Text(paymentMethodLabel(p.method))
                            if (!p.note.isNullOrBlank()) Text(p.note, style = MaterialTheme.typography.bodySmall)
                        }
                    },
                    trailingContent = {
                        Column(horizontalAlignment = Alignment.End) {
                            Text(money(p.amountCentimes), fontWeight = FontWeight.SemiBold)
                            if (p.localOnly) NotSyncedBadge()
                        }
                    },
                    modifier = Modifier.clickable(enabled = p.orderId != null) { p.orderId?.let { nav.navigate(Routes.order(it)) } },
                )
                HorizontalDivider()
            }
        }
    }
}

/** Unpaid balances per market (CEO: all, employee: own markets), computed by the server. */
@Composable
fun DebtsScreen(nav: NavHostController, onBack: (() -> Unit)?) {
    val c = LocalContainer.current
    val context = LocalContext.current
    var data by remember { mutableStateOf<Cached<DebtListDto>?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    var reload by remember { mutableIntStateOf(0) }
    LaunchedEffect(reload) {
        error = null
        try {
            data = c.online.debts()
        } catch (e: Exception) {
            error = ErrorTexts.of(context, e)
        }
    }
    ScreenFrame(stringResource(R.string.nav_debts), onBack = onBack) {
        LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            item {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text(stringResource(R.string.debts_total), Modifier.weight(1f), style = MaterialTheme.typography.titleMedium)
                    data?.let { MoneyText(it.value.totalBalanceCentimes, style = MaterialTheme.typography.titleLarge, color = MaterialTheme.colorScheme.error) }
                }
            }
            item {
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                    OutlinedButton(onClick = { reload++ }) { Text(stringResource(R.string.refresh)) }
                    OutlinedButton(onClick = { nav.navigate(Routes.PAYMENTS) }) { Text(stringResource(R.string.payments)) }
                }
            }
            data?.let { d -> if (!d.fresh) item { InfoBanner(stringResource(R.string.offline_copy, Time.dateTime(d.fetchedAt))) } }
            error?.let { e -> item { ErrorBanner(e) } }
            val d = data
            if (d == null && error == null) item { LoadingBox() }
            if (d != null && d.value.items.isEmpty()) item { EmptyState(stringResource(R.string.debts_empty)) }
            if (d != null) {
                items(d.value.items, key = { it.marketId }) { r ->
                    val days = Time.daysSince(r.oldestDeliveredAt)
                    SectionCard(title = null, modifier = Modifier.clickable { nav.navigate(Routes.market(r.marketId)) }) {
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            Text(r.marketName, Modifier.weight(1f), style = MaterialTheme.typography.titleMedium)
                            MoneyText(r.balanceCentimes, style = MaterialTheme.typography.titleMedium, color = MaterialTheme.colorScheme.error)
                        }
                        Text(
                            pluralStringResource(R.plurals.debts_row, r.invoiceCount, r.invoiceCount, money(r.totalCentimes), money(r.paidCentimes)),
                            style = MaterialTheme.typography.bodySmall,
                        )
                        if (days != null) {
                            // Same rule as the web dashboard: 60 days or more unpaid is shown in red.
                            Text(
                                pluralStringResource(R.plurals.debts_days_unpaid, days.toInt(), days.toInt()),
                                style = MaterialTheme.typography.bodySmall,
                                color = if (days >= 60) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurfaceVariant,
                                fontWeight = if (days >= 60) FontWeight.SemiBold else FontWeight.Normal,
                            )
                        }
                    }
                }
            }
        }
    }
}
