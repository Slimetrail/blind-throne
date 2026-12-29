package com.slimetrail.blindthrone

import android.annotation.SuppressLint
import android.graphics.Color
import android.media.AudioManager
import android.os.Bundle
import android.view.ViewGroup
import android.view.WindowManager
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import android.widget.Toast
import androidx.activity.OnBackPressedCallback
import androidx.appcompat.app.AppCompatActivity
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import androidx.webkit.WebViewAssetLoader
import java.io.ByteArrayInputStream

/**
 * Blind Throne (Build 3 · Version 1) - Android WebView wrapper (vc16).
 * Serves the bundled web runtime from app assets via WebViewAssetLoader at
 * https://appassets.androidplatform.net/assets/index.html (origin: https://appassets.androidplatform.net).
 * Includes INTERNET & BILLING permissions for Online Family Tables; Offline mode works with no network.
 */
class MainActivity : AppCompatActivity() {

    private lateinit var webView: WebView
    private lateinit var billingBridge: BillingBridge
    private var lastBackPressMs: Long = 0L

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        volumeControlStream = AudioManager.STREAM_MUSIC

        WindowCompat.setDecorFitsSystemWindows(window, false)
        if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.P) {
            window.attributes = window.attributes.apply {
                layoutInDisplayCutoutMode =
                    WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES
            }
        }
        window.addFlags(WindowManager.LayoutParams.FLAG_HARDWARE_ACCELERATED)
        hideSystemBars()

        WebView.setWebContentsDebuggingEnabled(false)

        val assetLoader = WebViewAssetLoader.Builder()
            .setDomain(APP_ASSETS_HOST)
            .addPathHandler("/assets/", WebViewAssetLoader.AssetsPathHandler(this))
            .build()

        webView = WebView(this).apply {
            setBackgroundColor(Color.parseColor("#000000"))
            setLayerType(WebView.LAYER_TYPE_HARDWARE, null)
            layoutParams = FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
            )
            isVerticalScrollBarEnabled = false
            isHorizontalScrollBarEnabled = false
            overScrollMode = WebView.OVER_SCROLL_NEVER

            settings.apply {
                javaScriptEnabled = true
                domStorageEnabled = true
                @Suppress("DEPRECATION")
                databaseEnabled = true
                mediaPlaybackRequiresUserGesture = false
                allowFileAccess = false
                allowContentAccess = false
                setSupportZoom(false)
                builtInZoomControls = false
                displayZoomControls = false
                cacheMode = WebSettings.LOAD_DEFAULT
            }

            webViewClient = object : WebViewClient() {
                override fun shouldInterceptRequest(
                    view: WebView,
                    request: WebResourceRequest
                ): WebResourceResponse? {
                    return serveMedia(request) ?: assetLoader.shouldInterceptRequest(request.url)
                }

                override fun shouldOverrideUrlLoading(
                    view: WebView,
                    request: WebResourceRequest
                ): Boolean {
                    return request.url.host != APP_ASSETS_HOST
                }
            }
        }

        billingBridge = BillingBridge(this, webView)
        webView.addJavascriptInterface(billingBridge, "BlindThroneBilling")
        billingBridge.start()

        val root = FrameLayout(this).apply {
            setBackgroundColor(Color.parseColor("#000000"))
            addView(webView)
        }
        setContentView(root)

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                val now = System.currentTimeMillis()
                if (now - lastBackPressMs < 2000L) {
                    finish()
                } else {
                    lastBackPressMs = now
                    Toast.makeText(
                        this@MainActivity,
                        "Press back again to exit",
                        Toast.LENGTH_SHORT
                    ).show()
                }
            }
        })

        if (savedInstanceState != null) {
            webView.restoreState(savedInstanceState)
        } else {
            webView.loadUrl(START_URL)
        }
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        webView.saveState(outState)
    }

    override fun onWindowFocusChanged(hasFocus: Boolean) {
        super.onWindowFocusChanged(hasFocus)
        if (hasFocus) {
            hideSystemBars()
        }
    }

    override fun onPause() {
        webView.evaluateJavascript("window.__btAppLifecycle && window.__btAppLifecycle(true);", null)
        webView.onPause()
        webView.pauseTimers()
        super.onPause()
    }

    override fun onResume() {
        super.onResume()
        webView.resumeTimers()
        webView.onResume()
        webView.evaluateJavascript("window.__btAppLifecycle && window.__btAppLifecycle(false);", null)
        hideSystemBars()
    }

    private fun serveMedia(request: WebResourceRequest): WebResourceResponse? {
        val uri = request.url
        if (request.method != "GET" || uri.host != APP_ASSETS_HOST) return null
        val path = uri.path ?: return null
        if (!path.startsWith("/assets/")) return null
        val asset = path.removePrefix("/assets/")
        if (asset.split("/").any { it == ".." || it == "." || it.isEmpty() }) return null
        val mime = when (asset.substringAfterLast('.', "").lowercase()) {
            "mp4" -> "video/mp4"
            "ogg" -> "audio/ogg"
            "mp3" -> "audio/mpeg"
            else -> return null
        }
        return try {
            val data = assets.open(asset).use { it.readBytes() }
            val size = data.size.toLong()
            val range = request.requestHeaders.entries
                .firstOrNull { it.key.equals("Range", ignoreCase = true) }?.value
            val headers = mutableMapOf(
                "Accept-Ranges" to "bytes",
                "Cache-Control" to "no-cache"
            )
            val match = range?.let { Regex("^bytes=(\\d*)-(\\d*)$").matchEntire(it.trim()) }
            if (match != null && (match.groupValues[1].isNotEmpty() || match.groupValues[2].isNotEmpty())) {
                val first = match.groupValues[1]
                val last = match.groupValues[2]
                val start: Long
                val end: Long
                if (first.isEmpty()) {
                    val suffix = last.toLongOrNull() ?: Long.MAX_VALUE
                    start = (size - suffix).coerceAtLeast(0L)
                    end = size - 1
                } else {
                    start = first.toLongOrNull() ?: Long.MAX_VALUE
                    end = if (last.isEmpty()) size - 1 else
                        (last.toLongOrNull() ?: Long.MAX_VALUE).coerceAtMost(size - 1)
                }
                if (start >= size || start > end) {
                    headers["Content-Range"] = "bytes */$size"
                    headers["Content-Length"] = "0"
                    WebResourceResponse(mime, null, 416, "Range Not Satisfiable", headers,
                        ByteArrayInputStream(ByteArray(0)))
                } else {
                    val length = (end - start + 1).toInt()
                    headers["Content-Range"] = "bytes $start-$end/$size"
                    headers["Content-Length"] = length.toString()
                    WebResourceResponse(mime, null, 206, "Partial Content", headers,
                        ByteArrayInputStream(data, start.toInt(), length))
                }
            } else {
                headers["Content-Length"] = size.toString()
                WebResourceResponse(mime, null, 200, "OK", headers, ByteArrayInputStream(data))
            }
        } catch (e: java.io.IOException) {
            null
        }
    }

    override fun onDestroy() {
        if (::billingBridge.isInitialized) billingBridge.destroy()
        webView.stopLoading()
        (webView.parent as? ViewGroup)?.removeView(webView)
        webView.destroy()
        super.onDestroy()
    }

    private fun hideSystemBars() {
        val controller = WindowInsetsControllerCompat(window, window.decorView)
        controller.systemBarsBehavior =
            WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
        controller.hide(WindowInsetsCompat.Type.systemBars())
    }

    companion object {
        private const val APP_ASSETS_HOST = "appassets.androidplatform.net"
        private const val START_URL = "https://$APP_ASSETS_HOST/assets/index.html"
    }
}
