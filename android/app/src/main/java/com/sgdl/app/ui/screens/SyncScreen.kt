package com.sgdl.app.ui.screens

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.Button
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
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
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.navigation.NavHostController
import com.sgdl.app.R
import com.sgdl.app.core.Time
import com.sgdl.app.data.api.AppJson
import com.sgdl.app.data.db.SyncOpEntity
import com.sgdl.app.sync.SyncEngine
import com.sgdl.app.sync.SyncOutcome
import com.sgdl.app.ui.LocalContainer
import com.sgdl.app.ui.Routes
import com.sgdl.app.ui.common.Badge
import com.sgdl.app.ui.common.ConfirmDialog
import com.sgdl.app.ui.common.ErrorBanner
import com.sgdl.app.ui.common.InfoBanner
import com.sgdl.app.ui.common.ScreenFrame
import com.sgdl.app.ui.common.SectionCard
import com.sgdl.app.ui.common.errorText
import com.sgdl.app.ui.common.money
import com.sgdl.app.ui.common.opTypeLabel
import com.sgdl.app.ui.theme.StatusColors
import kotlinx.coroutines.launch
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.longOrNull

/** One line describing what an operation does, so the person can decide about it. */
@Composable
private fun opSummary(opType: String, payload: String): String? {
    val o = runCatching { AppJson.parseToJsonElement(payload).jsonObject }.getOrNull() ?: return null
    return when (opType) {
        "payment.create" -> o["amountCentimes"]?.jsonPrimitive?.longOrNull?.let { money(it) }
        "market.create" -> o["name"]?.jsonPrimitive?.contentOrNull
        "market_note.create" -> o["content"]?.jsonPrimitive?.contentOrNull?.take(80)
        "order.create", "order.update" -> runCatching { o["items"]?.jsonArray?.size }.getOrNull()?.let { pluralStringResource(R.plurals.sync_order_lines, it, it) }
        "order.cancel" -> o["reason"]?.jsonPrimitive?.contentOrNull
        "visit.checkout" -> o["result"]?.jsonPrimitive?.contentOrNull
        "visit.cancel" -> o["reason"]?.jsonPrimitive?.contentOrNull
        else -> null
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
fun SyncScreen(nav: NavHostController, onBack: () -> Unit) {
    val c = LocalContainer.current
    val scope = rememberCoroutineScope()
    val pending by c.db.sync().observePending().collectAsStateWithLifecycle(emptyList())
    val problems by c.db.sync().observeProblems().collectAsStateWithLifecycle(emptyList())
    val log by c.db.sync().observeConflictLog().collectAsStateWithLifecycle(emptyList())
    val lastSync by c.db.sync().observeMeta(SyncEngine.META_LAST_SYNC).collectAsStateWithLifecycle(null)
    val running by c.syncEngine.running.collectAsStateWithLifecycle()
    val outcome by c.syncEngine.lastOutcome.collectAsStateWithLifecycle()
    var dismissing by remember { mutableStateOf<SyncOpEntity?>(null) }
    var showLog by rememberSaveable { mutableStateOf(false) }

    ScreenFrame(stringResource(R.string.sync_title), onBack = onBack) {
        LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            item {
                SectionCard {
                    Text(stringResource(R.string.sync_pending_count, pending.size), style = MaterialTheme.typography.titleMedium)
                    Text(
                        if (lastSync == null) stringResource(R.string.sync_never) else stringResource(R.string.sync_last, Time.dateTime(lastSync)),
                        style = MaterialTheme.typography.bodySmall,
                    )
                    when (val o = outcome) {
                        is SyncOutcome.Offline -> InfoBanner(stringResource(R.string.sync_offline))
                        is SyncOutcome.AuthRequired -> ErrorBanner(stringResource(R.string.err_session_expired))
                        is SyncOutcome.ServerError -> ErrorBanner(errorText(o.code))
                        else -> Unit
                    }
                    Button(onClick = { scope.launch { c.syncEngine.run() } }, enabled = !running) {
                        Text(stringResource(if (running) R.string.sync_running else R.string.sync_now))
                    }
                    Text(stringResource(R.string.sync_explanation), style = MaterialTheme.typography.bodySmall)
                }
            }

            item { Text(stringResource(R.string.sync_errors), style = MaterialTheme.typography.titleMedium) }
            if (problems.isEmpty()) item { Text(stringResource(R.string.sync_no_errors), style = MaterialTheme.typography.bodyMedium) }
            items(problems, key = { it.seq }) { op ->
                ProblemCard(
                    op = op,
                    onRetry = { confirmDuplicate -> scope.launch { c.repo.retry(op.seq, confirmDuplicate); c.syncEngine.run() } },
                    onDismiss = { dismissing = op },
                    onOpen = when {
                        op.opType.startsWith("order.") && op.entityId != null -> ({ nav.navigate(Routes.order(op.entityId)) })
                        op.opType.startsWith("market") && op.entityId != null && op.opType == "market.create" -> ({ nav.navigate(Routes.market(op.entityId)) })
                        else -> null
                    },
                )
            }

            if (pending.isNotEmpty()) {
                item { Text(stringResource(R.string.sync_pending_list), style = MaterialTheme.typography.titleMedium) }
                items(pending, key = { "p" + it.seq }) { op ->
                    Column {
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            Text(opTypeLabel(op.opType), Modifier.weight(1f), style = MaterialTheme.typography.bodyLarge)
                            Text(Time.dateTime(op.createdAt), style = MaterialTheme.typography.bodySmall)
                        }
                        opSummary(op.opType, op.payload)?.let { Text(it, style = MaterialTheme.typography.bodySmall) }
                        if (op.attempts > 0 && op.errorCode != null) {
                            Text(stringResource(R.string.sync_will_retry, errorText(op.errorCode, op.errorMessage)), style = MaterialTheme.typography.bodySmall, color = StatusColors.warning)
                        }
                        HorizontalDivider(Modifier.padding(top = 6.dp))
                    }
                }
            }

            item {
                TextButton(onClick = { showLog = !showLog }) {
                    Text(stringResource(if (showLog) R.string.sync_hide_log else R.string.sync_show_log, log.size))
                }
            }
            if (showLog) {
                items(log, key = { "l" + it.id }) { e ->
                    Column {
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            Text(opTypeLabel(e.opType), Modifier.weight(1f), style = MaterialTheme.typography.bodyMedium)
                            if (e.dismissed) Badge(stringResource(R.string.sync_dismissed), MaterialTheme.colorScheme.outline)
                        }
                        Text("${Time.dateTime(e.createdAt)} · ${errorText(e.errorCode, e.message)}", style = MaterialTheme.typography.bodySmall)
                        opSummary(e.opType, e.payload)?.let { Text(it, style = MaterialTheme.typography.bodySmall) }
                        HorizontalDivider(Modifier.padding(top = 6.dp))
                    }
                }
            }
        }
    }

    dismissing?.let { op ->
        val financial = op.opType in SyncEngine.FINANCIAL
        ConfirmDialog(
            title = stringResource(R.string.sync_dismiss_title),
            text = stringResource(if (financial) R.string.sync_dismiss_financial else R.string.sync_dismiss_text),
            confirmLabel = stringResource(R.string.sync_dismiss),
            onConfirm = {
                dismissing = null
                scope.launch { c.repo.dismiss(op.seq) }
            },
            onDismiss = { dismissing = null },
            extra = {
                Text(opTypeLabel(op.opType), fontWeight = FontWeight.SemiBold)
                opSummary(op.opType, op.payload)?.let { Text(it) }
            },
        )
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun ProblemCard(op: SyncOpEntity, onRetry: (Boolean) -> Unit, onDismiss: () -> Unit, onOpen: (() -> Unit)?) {
    val conflict = op.status == SyncEngine.STATUS_CONFLICT
    val heldBack = op.errorCode == SyncEngine.DEPENDS_ON_FAILED_OP
    SectionCard {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(opTypeLabel(op.opType), Modifier.weight(1f), style = MaterialTheme.typography.titleSmall)
            Badge(
                stringResource(if (conflict) R.string.sync_status_conflict else R.string.sync_status_failed),
                if (conflict) StatusColors.warning else MaterialTheme.colorScheme.error,
            )
        }
        opSummary(op.opType, op.payload)?.let { Text(it, style = MaterialTheme.typography.bodyMedium) }
        Text(errorText(op.errorCode, op.errorMessage), style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.error)
        if (conflict) Text(stringResource(R.string.sync_conflict_explanation), style = MaterialTheme.typography.bodySmall)
        Text(Time.dateTime(op.createdAt), style = MaterialTheme.typography.bodySmall)
        FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            if (!conflict && !heldBack) {
                if (op.errorCode == "DUPLICATE_WARNING" && op.opType == "market.create") {
                    Button(onClick = { onRetry(true) }) { Text(stringResource(R.string.create_anyway)) }
                } else {
                    Button(onClick = { onRetry(false) }) { Text(stringResource(R.string.retry)) }
                }
            }
            if (onOpen != null) OutlinedButton(onClick = onOpen) { Text(stringResource(R.string.open)) }
            OutlinedButton(onClick = onDismiss) { Text(stringResource(R.string.sync_dismiss)) }
        }
    }
}
