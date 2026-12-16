package com.sgdl.app.data.api

import kotlinx.serialization.json.JsonObject
import retrofit2.Call
import retrofit2.Response
import retrofit2.http.Body
import retrofit2.http.GET
import retrofit2.http.PATCH
import retrofit2.http.POST
import retrofit2.http.Path
import retrofit2.http.Query

/** REST API under {API_BASE_URL}/api/v1/. Errors are {"error":{"code","message","details"}}. */
interface KallosApi {
    @POST("auth/login")
    suspend fun login(@Body body: LoginRequest): SessionDto

    /** Synchronous on purpose: called from OkHttp's Authenticator thread. */
    @POST("auth/refresh")
    fun refreshCall(@Body body: RefreshRequest): Call<SessionDto>

    @POST("auth/logout")
    suspend fun logout(@Body body: LogoutRequest): Response<Unit>

    @POST("auth/change-password")
    suspend fun changePassword(@Body body: ChangePasswordRequest): SessionDto

    @GET("auth/me")
    suspend fun me(): SessionDto

    @GET("legal/{doc}")
    suspend fun legalDocument(@Path("doc") doc: String, @Query("lang") lang: String): LegalDocDto

    @POST("legal/accept")
    suspend fun acceptLegal(@Body body: LegalAcceptRequest): Response<Unit>

    @PATCH("settings/me")
    suspend fun updateSettings(@Body body: SettingsPatch): Response<Unit>

    @POST("sync/push")
    suspend fun push(@Body body: PushRequest): PushResponse

    @GET("sync/pull")
    suspend fun pull(
        @Query("entities") entities: String?,
        @Query("since") since: String?,
        @Query("cursors") cursors: String?,
        @Query("limit") limit: Int,
    ): PullResponse

    @GET("orders/{id}")
    suspend fun order(@Path("id") id: String): JsonObject

    @GET("markets/{id}")
    suspend fun market(@Path("id") id: String): JsonObject

    @GET("visits/{id}")
    suspend fun visit(@Path("id") id: String): JsonObject

    @GET("payments/{id}")
    suspend fun payment(@Path("id") id: String): JsonObject

    @GET("debts")
    suspend fun debts(): DebtListDto

    @GET("inventory")
    suspend fun inventory(): InventoryListDto

    @POST("locations/start")
    suspend fun locationStart(@Body body: LocationStartRequest): LocationStartResponse

    @POST("locations/update")
    suspend fun locationUpdate(@Body body: LocationUpdateRequest): Response<Unit>

    @POST("locations/stop")
    suspend fun locationStop(@Body body: LocationStopRequest): Response<Unit>
}
