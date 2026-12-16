package com.sgdl.app.data.session

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import com.sgdl.app.data.api.LegalStatusDto
import com.sgdl.app.data.api.PreferencesDto
import com.sgdl.app.data.api.SessionDto
import com.sgdl.app.data.api.UserDto
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/** Who is signed in, and what the server still requires before the app can be used. */
@Serializable
data class Session(
    val user: UserDto,
    val mustChangePassword: Boolean,
    val legal: LegalStatusDto,
    val preferences: PreferencesDto = PreferencesDto(),
)

/**
 * Tokens and the session, encrypted at rest with an AES-256-GCM key held in the Android
 * Keystore (the key never leaves the secure hardware / keystore daemon). Not backed up.
 */
class SessionStore(context: Context, private val json: Json) {
    private val prefs = context.getSharedPreferences("session", Context.MODE_PRIVATE)
    private val cipher = KeystoreCipher("kallos_session_v1")

    @Volatile
    private var access: String? = null

    @Volatile
    private var refresh: String? = null

    private val _state = MutableStateFlow(load())
    val state: StateFlow<Session?> = _state.asStateFlow()

    /** Set when the server refused the refresh token (signed out elsewhere, password changed). */
    private val _expired = MutableStateFlow(false)
    val expired: StateFlow<Boolean> = _expired.asStateFlow()

    val current: Session? get() = _state.value

    init {
        access = read(K_ACCESS)
        refresh = read(K_REFRESH)
    }

    val accessToken: String? get() = access
    val refreshToken: String? get() = refresh

    private fun load(): Session? = read(K_SESSION)?.let {
        try {
            json.decodeFromString(Session.serializer(), it)
        } catch (_: Exception) {
            null
        }
    }

    private fun read(key: String): String? = prefs.getString(key, null)?.let { cipher.decrypt(it) }

    private fun write(key: String, value: String?) {
        val e = prefs.edit()
        if (value == null) e.remove(key) else e.putString(key, cipher.encrypt(value))
        e.apply()
    }

    @Synchronized
    fun saveTokens(accessToken: String, refreshToken: String) {
        access = accessToken
        refresh = refreshToken
        write(K_ACCESS, accessToken)
        write(K_REFRESH, refreshToken)
    }

    @Synchronized
    fun saveSession(dto: SessionDto) {
        if (dto.accessToken != null && dto.refreshToken != null) saveTokens(dto.accessToken, dto.refreshToken)
        val s = Session(dto.user, dto.mustChangePassword, dto.legal, dto.preferences)
        write(K_SESSION, json.encodeToString(Session.serializer(), s))
        _expired.value = false
        _state.value = s
    }

    @Synchronized
    fun update(transform: (Session) -> Session) {
        val s = _state.value ?: return
        val next = transform(s)
        write(K_SESSION, json.encodeToString(Session.serializer(), next))
        _state.value = next
    }

    fun markMustChangePassword() = update { it.copy(mustChangePassword = true) }

    fun markLegalRequired() = update { it.copy(legal = it.legal.copy(accepted = false)) }

    @Synchronized
    fun clear() {
        access = null
        refresh = null
        prefs.edit().clear().apply()
        _state.value = null
    }

    /** The refresh token was refused: sign out locally and tell the login screen why. */
    fun expire() {
        clear()
        _expired.value = true
    }

    private companion object {
        const val K_ACCESS = "access"
        const val K_REFRESH = "refresh"
        const val K_SESSION = "session"
    }
}

/** AES/GCM with a non-exportable Android Keystore key. */
class KeystoreCipher(private val alias: String) {
    private fun key(): SecretKey {
        val ks = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        (ks.getKey(alias, null) as? SecretKey)?.let { return it }
        val generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore")
        generator.init(
            KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .build(),
        )
        return generator.generateKey()
    }

    fun encrypt(plain: String): String {
        val c = Cipher.getInstance("AES/GCM/NoPadding")
        c.init(Cipher.ENCRYPT_MODE, key())
        return Base64.encodeToString(c.iv + c.doFinal(plain.toByteArray(Charsets.UTF_8)), Base64.NO_WRAP)
    }

    /** Null when the value cannot be read (key reset after a device restore, corruption). */
    fun decrypt(encoded: String): String? = try {
        val bytes = Base64.decode(encoded, Base64.NO_WRAP)
        val c = Cipher.getInstance("AES/GCM/NoPadding")
        c.init(Cipher.DECRYPT_MODE, key(), GCMParameterSpec(128, bytes, 0, 12))
        String(c.doFinal(bytes, 12, bytes.size - 12), Charsets.UTF_8)
    } catch (_: Exception) {
        null
    }
}
