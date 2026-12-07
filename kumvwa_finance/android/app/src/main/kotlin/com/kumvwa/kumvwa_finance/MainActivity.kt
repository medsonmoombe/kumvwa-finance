package com.kumvwa.kumvwa_finance

import android.os.Bundle
import android.view.WindowManager
import io.flutter.embedding.android.FlutterActivity
import io.flutter.embedding.engine.FlutterEngine
import io.flutter.plugin.common.MethodChannel

/**
 * Host of the Flutter UI plus one small window flag.
 *
 * Screens showing money or personal details ask for FLAG_SECURE, which keeps
 * them out of screenshots, screen recordings and the recent-apps thumbnail.
 * The flag is toggled from Dart by `SecureScreen`.
 */
class MainActivity : FlutterActivity() {
    private var secureScreen = false

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        applySecureFlag()
    }

    override fun configureFlutterEngine(flutterEngine: FlutterEngine) {
        super.configureFlutterEngine(flutterEngine)
        MethodChannel(flutterEngine.dartExecutor.binaryMessenger, CHANNEL)
            .setMethodCallHandler { call, result ->
                when (call.method) {
                    "setSecure" -> {
                        secureScreen = call.arguments as? Boolean ?: false
                        applySecureFlag()
                        result.success(null)
                    }
                    else -> result.notImplemented()
                }
            }
    }

    private fun applySecureFlag() {
        if (secureScreen) {
            window.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
        } else {
            window.clearFlags(WindowManager.LayoutParams.FLAG_SECURE)
        }
    }

    private companion object {
        const val CHANNEL = "kumvwa/secure_screen"
    }
}
