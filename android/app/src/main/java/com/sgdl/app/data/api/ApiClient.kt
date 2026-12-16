package com.sgdl.app.data.api

import com.sgdl.app.data.session.SessionStore
import kotlinx.serialization.json.Json
import okhttp3.Authenticator
import okhttp3.Interceptor
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.Route
import retrofit2.Retrofit
import retrofit2.converter.kotlinx.serialization.asConverterFactory
import java.io.IOException
import java.util.concurrent.TimeUnit

val AppJson = Json {
    ignoreUnknownKeys = true
    explicitNulls = false
    encodeDefaults = true
    coerceInputValues = true
}

/**
 * HTTP client: Bearer access token on every call, transparent rotation of the refresh
 * token on 401, and session flags kept in step with the server's 403 gates.
 */
class ApiClient(baseUrl: String, private val session: SessionStore, private val userAgent: String) {
    val json: Json = AppJson
    private val converter = json.asConverterFactory("application/json".toMediaType())

    private val plain: OkHttpClient = OkHttpClient.Builder()
        .connectTimeout(15, TimeUnit.SECONDS)
        .readTimeout(30, TimeUnit.SECONDS)
        .writeTimeout(30, TimeUnit.SECONDS)
        .addInterceptor { chain -> chain.proceed(chain.request().newBuilder().header("User-Agent", userAgent).build()) }
        .build()

    private val apiRoot = baseUrl.trimEnd('/') + "/api/v1/"

    /** Used only for /auth/refresh, without the authenticator (no recursion). */
    private val refreshApi: KallosApi = Retrofit.Builder().baseUrl(apiRoot).client(plain)
        .addConverterFactory(converter).build().create(KallosApi::class.java)

    val http: OkHttpClient = plain.newBuilder()
        .addInterceptor(AuthInterceptor())
        .authenticator(TokenAuthenticator())
        .build()

    val api: KallosApi = Retrofit.Builder().baseUrl(apiRoot).client(http)
        .addConverterFactory(converter).build().create(KallosApi::class.java)

    private inner class AuthInterceptor : Interceptor {
        override fun intercept(chain: Interceptor.Chain): Response {
            val token = session.accessToken
            val request = if (token != null && chain.request().header("Authorization") == null) {
                chain.request().newBuilder().header("Authorization", "Bearer $token").build()
            } else {
                chain.request()
            }
            val response = chain.proceed(request)
            if (response.code == 403) {
                val body = try {
                    response.peekBody(4_096).string()
                } catch (_: IOException) {
                    ""
                }
                when {
                    "\"MUST_CHANGE_PASSWORD\"" in body -> session.markMustChangePassword()
                    "\"LEGAL_ACCEPTANCE_REQUIRED\"" in body -> session.markLegalRequired()
                }
            }
            return response
        }
    }

    private inner class TokenAuthenticator : Authenticator {
        private val lock = Any()

        override fun authenticate(route: Route?, response: Response): Request? {
            val sent = response.request.header("Authorization")?.removePrefix("Bearer ") ?: return null
            if (priorResponses(response) >= 2) return null
            synchronized(lock) {
                // Another request already rotated the tokens while this one waited.
                val latest = session.accessToken
                if (latest != null && latest != sent) return withToken(response.request, latest)

                val refresh = session.refreshToken ?: return null
                val result = try {
                    refreshApi.refreshCall(RefreshRequest(refresh)).execute()
                } catch (_: IOException) {
                    return null // offline: keep the session, let the call fail as a network error
                }
                if (result.isSuccessful) {
                    val body = result.body() ?: return null
                    session.saveSession(body)
                    return body.accessToken?.let { withToken(response.request, it) }
                }
                val error = ApiErrors.parse(json, result.code(), result.errorBody()?.string())
                return when {
                    error.code == "REFRESH_RACE" -> {
                        // Rotated by a parallel refresh within the grace window: use the newest token.
                        val newest = session.accessToken
                        if (newest != null && newest != sent) withToken(response.request, newest) else null
                    }
                    result.code() == 401 -> {
                        session.expire()
                        null
                    }
                    else -> null
                }
            }
        }

        private fun withToken(request: Request, token: String) =
            request.newBuilder().header("Authorization", "Bearer $token").build()

        private fun priorResponses(response: Response): Int {
            var count = 1
            var prior = response.priorResponse
            while (prior != null) {
                count++
                prior = prior.priorResponse
            }
            return count
        }
    }
}
