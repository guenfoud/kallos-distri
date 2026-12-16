package com.sgdl.app.ui.screens

import androidx.appcompat.app.AppCompatDelegate
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.Checkbox
import androidx.compose.material3.FilterChip
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Tab
import androidx.compose.material3.TabRow
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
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
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.unit.dp
import androidx.core.os.LocaleListCompat
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.sgdl.app.BuildConfig
import com.sgdl.app.R
import com.sgdl.app.core.Time
import com.sgdl.app.data.api.ApiException
import com.sgdl.app.data.api.LegalDocDto
import com.sgdl.app.data.repo.Cached
import com.sgdl.app.data.session.Session
import com.sgdl.app.ui.LocalContainer
import com.sgdl.app.ui.common.ErrorBanner
import com.sgdl.app.ui.common.ErrorTexts
import com.sgdl.app.ui.common.InfoBanner
import com.sgdl.app.ui.common.LoadingBox
import com.sgdl.app.ui.common.ScreenFrame
import kotlinx.coroutines.launch
import java.util.Locale

/** The app's language: the one chosen in the app, else the device's if supported, else French. */
fun appLanguage(): String {
    val chosen = AppCompatDelegate.getApplicationLocales().toLanguageTags()
    val tag = chosen.ifEmpty { Locale.getDefault().language }
    return listOf("fr", "ar", "en").firstOrNull { tag.startsWith(it) } ?: "fr"
}

fun setAppLanguage(tag: String) {
    AppCompatDelegate.setApplicationLocales(LocaleListCompat.forLanguageTags(tag))
}

@Composable
fun LanguagePicker(onPicked: (String) -> Unit = {}) {
    val current = appLanguage()
    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        // Each language is named in itself, as on the web app.
        for ((tag, label) in listOf("fr" to "Français", "ar" to "العربية", "en" to "English")) {
            FilterChip(
                selected = current == tag,
                onClick = {
                    if (current != tag) {
                        setAppLanguage(tag)
                        onPicked(tag)
                    }
                },
                label = { Text(label) },
            )
        }
    }
}

@Composable
private fun GateFrame(content: @Composable () -> Unit) {
    Scaffold { padding ->
        Box(Modifier.fillMaxSize().padding(padding), contentAlignment = Alignment.TopCenter) {
            Column(
                Modifier.widthIn(max = 520.dp).fillMaxSize().imePadding().verticalScroll(rememberScrollState()).padding(24.dp),
                verticalArrangement = Arrangement.spacedBy(16.dp),
            ) { content() }
        }
    }
}

@Composable
private fun PasswordField(value: String, onChange: (String) -> Unit, label: String, imeAction: ImeAction = ImeAction.Next) {
    var visible by rememberSaveable { mutableStateOf(false) }
    OutlinedTextField(
        value = value,
        onValueChange = onChange,
        label = { Text(label) },
        singleLine = true,
        visualTransformation = if (visible) VisualTransformation.None else PasswordVisualTransformation(),
        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password, imeAction = imeAction),
        trailingIcon = {
            TextButton(onClick = { visible = !visible }) {
                Text(stringResource(if (visible) R.string.password_hide else R.string.password_show))
            }
        },
        modifier = Modifier.fillMaxWidth(),
    )
}

@Composable
fun LoginScreen() {
    val c = LocalContainer.current
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var login by rememberSaveable { mutableStateOf("") }
    var password by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    val expired by c.session.expired.collectAsStateWithLifecycle()

    fun submit() {
        if (busy || login.isBlank() || password.isEmpty()) return
        scope.launch {
            busy = true
            error = null
            try {
                val dto = c.auth.login(login, password)
                // First sign-in on this device: use the language saved in the account.
                if (AppCompatDelegate.getApplicationLocales().isEmpty && dto.preferences.language != appLanguage()) {
                    setAppLanguage(dto.preferences.language)
                }
            } catch (e: Exception) {
                error = ErrorTexts.of(context, e)
            } finally {
                busy = false
            }
        }
    }

    GateFrame {
        Spacer(Modifier.height(24.dp))
        Text("Kallos Distri", style = MaterialTheme.typography.headlineMedium, color = MaterialTheme.colorScheme.primary)
        Text(stringResource(R.string.login_subtitle), style = MaterialTheme.typography.bodyLarge)
        LanguagePicker()
        if (expired) InfoBanner(stringResource(R.string.session_expired_notice))
        OutlinedTextField(
            value = login,
            onValueChange = { login = it },
            label = { Text(stringResource(R.string.login_identifier)) },
            singleLine = true,
            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Email, imeAction = ImeAction.Next),
            modifier = Modifier.fillMaxWidth(),
        )
        PasswordField(password, { password = it }, stringResource(R.string.login_password), ImeAction.Done)
        error?.let { ErrorBanner(it) }
        Button(onClick = { submit() }, enabled = !busy && login.isNotBlank() && password.isNotEmpty(), modifier = Modifier.fillMaxWidth()) {
            Text(stringResource(if (busy) R.string.login_signing_in else R.string.login_submit))
        }
        Text(
            stringResource(R.string.server_label, BuildConfig.API_BASE_URL),
            style = MaterialTheme.typography.labelSmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
    }
}

/** 8–128 characters, a letter and a digit, not the username (same rule as the server). */
fun passwordProblem(password: String, username: String): Boolean =
    password.length < 8 || password.length > 128 || !password.any { it.isLetter() } || !password.any { it.isDigit() } ||
        password.equals(username, ignoreCase = true)

@Composable
fun ChangePasswordScreen(forced: Boolean, onDone: () -> Unit, onBack: (() -> Unit)? = null) {
    val c = LocalContainer.current
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val session by c.session.state.collectAsStateWithLifecycle()
    var current by remember { mutableStateOf("") }
    var new by remember { mutableStateOf("") }
    var confirm by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    var done by remember { mutableStateOf(false) }
    val username = session?.user?.username.orEmpty()

    val body: @Composable () -> Unit = {
        if (forced) {
            Text(stringResource(R.string.password_must_change_title), style = MaterialTheme.typography.headlineSmall)
            Text(stringResource(R.string.password_must_change_text))
        }
        Text(stringResource(R.string.password_policy), style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
        PasswordField(current, { current = it }, stringResource(R.string.password_current))
        PasswordField(new, { new = it }, stringResource(R.string.password_new))
        PasswordField(confirm, { confirm = it }, stringResource(R.string.password_confirm), ImeAction.Done)
        if (confirm.isNotEmpty() && confirm != new) ErrorBanner(stringResource(R.string.password_mismatch))
        error?.let { ErrorBanner(it) }
        if (done) InfoBanner(stringResource(R.string.password_changed))
        Text(stringResource(R.string.password_signs_out_others), style = MaterialTheme.typography.bodySmall)
        Button(
            onClick = {
                scope.launch {
                    busy = true
                    error = null
                    try {
                        c.auth.changePassword(current, new)
                        done = true
                        current = ""
                        new = ""
                        confirm = ""
                        onDone()
                    } catch (e: Exception) {
                        error = ErrorTexts.of(context, e)
                    } finally {
                        busy = false
                    }
                }
            },
            enabled = !busy && current.isNotEmpty() && new == confirm && !passwordProblem(new, username),
            modifier = Modifier.fillMaxWidth(),
        ) { Text(stringResource(R.string.password_change)) }
        if (forced) {
            OutlinedButton(onClick = { scope.launch { c.auth.logout() } }, modifier = Modifier.fillMaxWidth()) {
                Text(stringResource(R.string.logout))
            }
        }
    }

    if (forced) {
        GateFrame(body)
    } else {
        ScreenFrame(stringResource(R.string.password_change), onBack = onBack) {
            Column(Modifier.fillMaxSize().imePadding().verticalScroll(rememberScrollState()).padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                body()
            }
        }
    }
}

@Composable
private fun LegalDocument(document: String) {
    val c = LocalContainer.current
    val context = LocalContext.current
    var doc by remember(document) { mutableStateOf<Cached<LegalDocDto>?>(null) }
    var error by remember(document) { mutableStateOf<String?>(null) }
    LaunchedEffect(document) {
        try {
            doc = c.online.legal(document, appLanguage())
        } catch (e: Exception) {
            error = ErrorTexts.of(context, e)
        }
    }
    val d = doc
    when {
        error != null -> ErrorBanner(error!!)
        d == null -> LoadingBox()
        else -> Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Text(d.value.title, style = MaterialTheme.typography.titleLarge)
            Text(stringResource(R.string.legal_version, d.value.version), style = MaterialTheme.typography.labelMedium)
            if (!d.fresh) InfoBanner(stringResource(R.string.offline_copy, Time.dateTime(d.fetchedAt)))
            Text(d.value.content, style = MaterialTheme.typography.bodyMedium)
        }
    }
}

@Composable
fun LegalGateScreen(session: Session) {
    val c = LocalContainer.current
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var terms by rememberSaveable { mutableStateOf(session.legal.termsAccepted) }
    var privacy by rememberSaveable { mutableStateOf(session.legal.privacyAccepted) }
    var reading by rememberSaveable { mutableStateOf<String?>(null) }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }

    GateFrame {
        Text(stringResource(R.string.legal_gate_title), style = MaterialTheme.typography.headlineSmall)
        Text(stringResource(R.string.legal_gate_text))
        Row(verticalAlignment = Alignment.CenterVertically) {
            Checkbox(checked = terms, onCheckedChange = { terms = it })
            Text(stringResource(R.string.legal_accept_terms, session.legal.termsVersion), Modifier.weight(1f))
        }
        TextButton(onClick = { reading = if (reading == "terms") null else "terms" }) { Text(stringResource(R.string.legal_terms)) }
        Row(verticalAlignment = Alignment.CenterVertically) {
            Checkbox(checked = privacy, onCheckedChange = { privacy = it })
            Text(stringResource(R.string.legal_accept_privacy, session.legal.privacyVersion), Modifier.weight(1f))
        }
        TextButton(onClick = { reading = if (reading == "privacy") null else "privacy" }) { Text(stringResource(R.string.legal_privacy)) }
        reading?.let { LegalDocument(it) }
        error?.let { ErrorBanner(it) }
        Button(
            onClick = {
                scope.launch {
                    busy = true
                    error = null
                    try {
                        c.auth.acceptLegal(session.legal.termsVersion, session.legal.privacyVersion)
                    } catch (e: Exception) {
                        if (e is ApiException && e.code == "LEGAL_VERSION_OUTDATED") runCatching { c.auth.refreshMe() }
                        error = ErrorTexts.of(context, e)
                    } finally {
                        busy = false
                    }
                }
            },
            enabled = terms && privacy && !busy,
            modifier = Modifier.fillMaxWidth(),
        ) { Text(stringResource(R.string.legal_accept)) }
        OutlinedButton(onClick = { scope.launch { c.auth.logout() } }, modifier = Modifier.fillMaxWidth()) {
            Text(stringResource(R.string.logout))
        }
    }
}

@Composable
fun LegalScreen(onBack: () -> Unit) {
    var tab by rememberSaveable { mutableIntStateOf(0) }
    ScreenFrame(stringResource(R.string.legal_title), onBack = onBack) {
        Column(Modifier.fillMaxSize()) {
            TabRow(selectedTabIndex = tab) {
                Tab(selected = tab == 0, onClick = { tab = 0 }, text = { Text(stringResource(R.string.legal_terms)) })
                Tab(selected = tab == 1, onClick = { tab = 1 }, text = { Text(stringResource(R.string.legal_privacy)) })
            }
            Column(Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).padding(16.dp)) {
                LegalDocument(if (tab == 0) "terms" else "privacy")
            }
        }
    }
}
