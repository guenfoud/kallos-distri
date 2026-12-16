package com.sgdl.app.data.api

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import retrofit2.HttpException
import retrofit2.Response
import java.io.IOException

/** An error answered by the server: HTTP status + stable error code (see the web's errors.* keys). */
class ApiException(
    val status: Int,
    val code: String,
    override val message: String,
    val details: JsonElement? = null,
) : Exception(message)

/** No answer from the server (offline, DNS, timeout, TLS). */
class NetworkException(cause: Throwable) : IOException(cause.message, cause)

object ApiErrors {
    fun parse(json: Json, status: Int, body: String?): ApiException {
        if (!body.isNullOrBlank()) {
            try {
                val err = json.parseToJsonElement(body).jsonObject["error"]?.jsonObject
                if (err != null) {
                    return ApiException(
                        status,
                        err["code"]?.jsonPrimitive?.contentOrNull ?: "HTTP_$status",
                        err["message"]?.jsonPrimitive?.contentOrNull ?: "",
                        err["details"],
                    )
                }
            } catch (_: Exception) {
                // not JSON (proxy page, HTML error): fall through
            }
        }
        return ApiException(status, if (status >= 500) "INTERNAL" else "HTTP_$status", "HTTP $status")
    }

    fun from(json: Json, e: HttpException): ApiException {
        val body = try {
            e.response()?.errorBody()?.string()
        } catch (_: Exception) {
            null
        }
        return parse(json, e.code(), body)
    }
}

/**
 * Runs an API call and maps failures to [ApiException] (server answered with an error)
 * or [NetworkException] (no answer). Anything else is a programming error and is rethrown.
 */
suspend fun <T> apiCall(json: Json, block: suspend () -> T): T {
    try {
        return block()
    } catch (e: HttpException) {
        throw ApiErrors.from(json, e)
    } catch (e: ApiException) {
        throw e
    } catch (e: NetworkException) {
        throw e
    } catch (e: IOException) {
        throw NetworkException(e)
    }
}

/** For endpoints declared as Response<Unit>: throws on a non-2xx answer. */
fun Response<*>.orThrow(json: Json) {
    if (!isSuccessful) {
        val body = try {
            errorBody()?.string()
        } catch (_: Exception) {
            null
        }
        throw ApiErrors.parse(json, code(), body)
    }
}
