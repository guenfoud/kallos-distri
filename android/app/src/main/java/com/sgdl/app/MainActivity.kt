package com.sgdl.app

import android.os.Bundle
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.appcompat.app.AppCompatActivity
import androidx.compose.runtime.CompositionLocalProvider
import com.sgdl.app.ui.AppRoot
import com.sgdl.app.ui.LocalContainer
import com.sgdl.app.ui.theme.KallosTheme

/** AppCompatActivity so per-app languages (fr / ar / en) also work before Android 13. */
class MainActivity : AppCompatActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge()
        super.onCreate(savedInstanceState)
        val container = (application as KallosApp).container
        setContent {
            CompositionLocalProvider(LocalContainer provides container) {
                KallosTheme { AppRoot() }
            }
        }
    }
}
