package com.sgdl.app.ui.theme

import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color

private val Light = lightColorScheme(
    primary = Color(0xFF8E3B63),
    onPrimary = Color.White,
    primaryContainer = Color(0xFFFFD8E7),
    onPrimaryContainer = Color(0xFF3A0021),
    secondary = Color(0xFF6F5862),
    onSecondary = Color.White,
    secondaryContainer = Color(0xFFF9DAE6),
    onSecondaryContainer = Color(0xFF28161F),
    tertiary = Color(0xFF7D5636),
    tertiaryContainer = Color(0xFFFFDCC2),
    onTertiaryContainer = Color(0xFF2E1500),
    background = Color(0xFFFFF8F8),
    surface = Color(0xFFFFF8F8),
    surfaceVariant = Color(0xFFF2DDE3),
    onSurfaceVariant = Color(0xFF514347),
    outline = Color(0xFF837377),
    error = Color(0xFFBA1A1A),
    errorContainer = Color(0xFFFFDAD6),
    onErrorContainer = Color(0xFF410002),
)

private val Dark = darkColorScheme(
    primary = Color(0xFFFFB0CF),
    onPrimary = Color(0xFF560F35),
    primaryContainer = Color(0xFF72254B),
    onPrimaryContainer = Color(0xFFFFD8E7),
    secondary = Color(0xFFDDBECA),
    onSecondary = Color(0xFF3E2A33),
    secondaryContainer = Color(0xFF564049),
    onSecondaryContainer = Color(0xFFF9DAE6),
    tertiary = Color(0xFFF0BC95),
    tertiaryContainer = Color(0xFF623F21),
    onTertiaryContainer = Color(0xFFFFDCC2),
    background = Color(0xFF191114),
    surface = Color(0xFF191114),
    surfaceVariant = Color(0xFF514347),
    onSurfaceVariant = Color(0xFFD5C2C7),
    outline = Color(0xFF9E8C91),
    error = Color(0xFFFFB4AB),
    errorContainer = Color(0xFF93000A),
    onErrorContainer = Color(0xFFFFDAD6),
)

/** Status colors that keep enough contrast in light and dark themes. */
object StatusColors {
    val success = Color(0xFF2E7D32)
    val warning = Color(0xFFB26A00)
    val info = Color(0xFF1565C0)
}

@Composable
fun KallosTheme(content: @Composable () -> Unit) {
    MaterialTheme(colorScheme = if (isSystemInDarkTheme()) Dark else Light, content = content)
}
