import java.net.URI
import java.util.Properties

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
    id("org.jetbrains.kotlin.plugin.compose")
    id("org.jetbrains.kotlin.plugin.serialization")
    id("com.google.devtools.ksp")
}

// ── API base URL per flavor (dimension "target") ─────────────────────────────
// emulator → http://10.0.2.2:4000 (the host machine seen from the Android emulator)
// lan      → lan-api-url.properties (apiUrl=…) or SGDL_LAN_API_URL; cleartext allowed to that host only
// staging  → staging-api-url.properties or SGDL_STAGING_API_URL; HTTPS only
// A missing or invalid URL fails only the builds of that flavor, with a clear message.

data class ApiUrl(val value: String?, val host: String?, val error: String?)

fun readApiUrl(fileName: String, envVar: String): String? {
    val file = rootProject.file(fileName)
    if (file.exists()) {
        val props = Properties()
        file.inputStream().use { props.load(it) }
        props.getProperty("apiUrl")?.trim()?.takeIf { it.isNotEmpty() }?.let { return it }
    }
    return System.getenv(envVar)?.trim()?.takeIf { it.isNotEmpty() }
}

fun validateApiUrl(raw: String?, httpsOnly: Boolean, source: String): ApiUrl {
    if (raw == null) return ApiUrl(null, null, "No API URL: create $source (see the .example file).")
    val uri = try {
        URI(raw)
    } catch (e: Exception) {
        return ApiUrl(null, null, "Invalid API URL in $source: ${e.message}")
    }
    val scheme = uri.scheme?.lowercase()
    val problem = when {
        scheme != "http" && scheme != "https" -> "must start with http:// or https://"
        httpsOnly && scheme != "https" -> "must use https://"
        uri.host.isNullOrBlank() -> "has no host"
        uri.userInfo != null -> "must not contain credentials"
        !(uri.path.isNullOrEmpty() || uri.path == "/") -> "must not contain a path (the app adds /api/v1/)"
        uri.query != null || uri.fragment != null -> "must not contain a query or fragment"
        else -> null
    }
    if (problem != null) return ApiUrl(null, null, "API URL in $source $problem: $raw")
    val port = if (uri.port == -1) "" else ":${uri.port}"
    return ApiUrl("$scheme://${uri.host}$port", uri.host, null)
}

val lanApi = validateApiUrl(readApiUrl("lan-api-url.properties", "SGDL_LAN_API_URL"), false, "android/lan-api-url.properties or SGDL_LAN_API_URL")
val stagingApi = validateApiUrl(readApiUrl("staging-api-url.properties", "SGDL_STAGING_API_URL"), true, "android/staging-api-url.properties or SGDL_STAGING_API_URL")

/** Writes res/xml/network_security_config.xml for the lan flavor: cleartext to the LAN host only. */
abstract class LanNetworkSecurityTask : DefaultTask() {
    @get:Input
    abstract val host: Property<String>

    @get:OutputDirectory
    abstract val outputDir: DirectoryProperty

    @TaskAction
    fun write() {
        val xmlDir = outputDir.get().asFile.resolve("xml")
        xmlDir.mkdirs()
        xmlDir.resolve("network_security_config.xml").writeText(
            """
            |<?xml version="1.0" encoding="utf-8"?>
            |<!-- Generated from lan-api-url.properties: cleartext HTTP only to the LAN API host. -->
            |<network-security-config>
            |    <base-config cleartextTrafficPermitted="false" />
            |    <domain-config cleartextTrafficPermitted="true">
            |        <domain includeSubdomains="false">${host.get()}</domain>
            |    </domain-config>
            |</network-security-config>
            |""".trimMargin(),
        )
    }
}


android {
    namespace = "com.sgdl.app"
    compileSdk = 35

    defaultConfig {
        applicationId = "com.sgdl.app"
        minSdk = 24
        targetSdk = 35
        versionCode = 1
        versionName = "1.0.0"
        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
        vectorDrawables.useSupportLibrary = true
    }

    flavorDimensions += "target"
    productFlavors {
        create("emulator") {
            dimension = "target"
            applicationIdSuffix = ".emulator"
            versionNameSuffix = "-emulator"
            buildConfigField("String", "API_BASE_URL", "\"http://10.0.2.2:4000\"")
        }
        create("lan") {
            dimension = "target"
            applicationIdSuffix = ".lan"
            versionNameSuffix = "-lan"
            buildConfigField("String", "API_BASE_URL", "\"${lanApi.value ?: "http://lan.invalid"}\"")
        }
        create("staging") {
            dimension = "target"
            applicationIdSuffix = ".staging"
            versionNameSuffix = "-staging"
            buildConfigField("String", "API_BASE_URL", "\"${stagingApi.value ?: "https://staging.invalid"}\"")
        }
    }

    buildTypes {
        debug {
            isMinifyEnabled = false
        }
        release {
            // Distributed as debug-signed APKs (spec); no Play Store release key in this repository.
            isMinifyEnabled = false
            signingConfig = signingConfigs.getByName("debug")
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
        isCoreLibraryDesugaringEnabled = true
    }
    kotlinOptions {
        jvmTarget = "17"
    }
    buildFeatures {
        compose = true
        buildConfig = true
    }
    sourceSets {
        // Unit tests read the money vectors shared with the server and the web app.
        getByName("test").resources.srcDir(rootProject.file("../shared"))
    }
    lint {
        abortOnError = true
        warningsAsErrors = false
        checkDependencies = false
        // New library versions appear constantly; versions are pinned on purpose.
        disable += setOf("GradleDependency", "NewerVersionAvailable", "AndroidGradlePluginVersion", "OldTargetApi")
    }
    packaging {
        resources.excludes += setOf("/META-INF/{AL2.0,LGPL2.1}", "/META-INF/LICENSE*")
    }
}

androidComponents {
    // One generator task per lan variant (lanDebug, lanRelease): each variant owns its output.
    onVariants(selector().withFlavor("target" to "lan")) { variant ->
        val taskName = "generate${variant.name.replaceFirstChar { it.uppercase() }}NetworkSecurityConfig"
        val generator = tasks.register<LanNetworkSecurityTask>(taskName) {
            host.set(lanApi.host ?: "lan.invalid")
            outputDir.set(layout.buildDirectory.dir("generated/netsec/${variant.name}"))
        }
        variant.sources.res?.addGeneratedSourceDirectory(generator, LanNetworkSecurityTask::outputDir)
    }
}

// Fail fast, and only for the flavor concerned, when its API URL is missing or invalid.
val checkLanApiUrl = tasks.register("checkLanApiUrl") {
    doLast { lanApi.error?.let { throw GradleException(it) } }
}
val checkStagingApiUrl = tasks.register("checkStagingApiUrl") {
    doLast { stagingApi.error?.let { throw GradleException(it) } }
}
tasks.matching { it.name.startsWith("preLan") && it.name.endsWith("Build") }.configureEach { dependsOn(checkLanApiUrl) }
tasks.matching { it.name.startsWith("preStaging") && it.name.endsWith("Build") }.configureEach { dependsOn(checkStagingApiUrl) }

dependencies {
    val composeBom = platform("androidx.compose:compose-bom:2024.12.01")
    implementation(composeBom)
    implementation("androidx.compose.ui:ui")
    implementation("androidx.compose.foundation:foundation")
    implementation("androidx.compose.material3:material3")
    implementation("androidx.compose.material:material-icons-core")

    implementation("androidx.core:core-ktx:1.13.1")
    implementation("androidx.appcompat:appcompat:1.7.0")
    implementation("androidx.activity:activity-compose:1.9.3")
    implementation("androidx.lifecycle:lifecycle-runtime-compose:2.8.7")
    implementation("androidx.lifecycle:lifecycle-process:2.8.7")
    implementation("androidx.navigation:navigation-compose:2.8.5")

    implementation("androidx.room:room-runtime:2.6.1")
    implementation("androidx.room:room-ktx:2.6.1")
    ksp("androidx.room:room-compiler:2.6.1")
    implementation("androidx.work:work-runtime-ktx:2.10.0")

    implementation("com.squareup.retrofit2:retrofit:2.11.0")
    implementation("com.squareup.retrofit2:converter-kotlinx-serialization:2.11.0")
    implementation("com.squareup.okhttp3:okhttp:4.12.0")
    implementation("org.jetbrains.kotlinx:kotlinx-serialization-json:1.7.3")
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.9.0")

    implementation("org.maplibre.gl:android-sdk:11.5.2")

    coreLibraryDesugaring("com.android.tools:desugar_jdk_libs:2.1.3")

    testImplementation("junit:junit:4.13.2")
    testImplementation("org.jetbrains.kotlinx:kotlinx-coroutines-test:1.9.0")
}
