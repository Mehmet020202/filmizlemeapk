package com.ozgurceizle.app

import android.annotation.SuppressLint
import android.app.Activity
import android.app.UiModeManager
import android.content.ContentValues
import android.content.Intent
import android.content.SharedPreferences
import android.content.pm.ActivityInfo
import android.content.pm.PackageManager
import android.content.res.Configuration
import android.graphics.Color
import android.graphics.Typeface
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Environment
import android.os.Message
import android.provider.DocumentsContract
import android.provider.MediaStore
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.view.WindowInsets
import android.view.WindowInsetsController
import android.view.WindowManager
import android.webkit.ConsoleMessage
import android.webkit.CookieManager
import android.webkit.JavascriptInterface
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.TextView
import android.widget.Toast
import org.json.JSONObject
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream

class MainActivity : Activity() {
    companion object {
        private const val REQ_PICK_FOLDER = 4102
        private const val REQ_POST_NOTIFICATIONS = 4103
        private const val PREFS_NAME = "ozgur_prefs"
        private const val KEY_TREE_URI = "download_tree_uri"
        private const val KEY_TREE_LABEL = "download_tree_label"
        private const val KEY_SEYIRTURK_SESSION = "seyirturk_session"
        private const val DEFAULT_FOLDER_LABEL = "İndirilenler / OzgurceIzle (Varsayılan)"
    }

    private lateinit var rootContainer: FrameLayout
    private lateinit var webView: WebView
    private lateinit var localServer: LocalServer
    private lateinit var prefs: SharedPreferences

    private var customView: View? = null
    private var customViewCallback: WebChromeClient.CustomViewCallback? = null
    private var savedOrientation: Int = ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED

    private var verifyOverlay: View? = null
    private var verifyWebView: WebView? = null
    private var verifyStatusView: TextView? = null

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        prefs = getSharedPreferences(PREFS_NAME, MODE_PRIVATE)
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)

        if (Build.VERSION.SDK_INT >= 33) {
            try {
                if (checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
                    requestPermissions(arrayOf(android.Manifest.permission.POST_NOTIFICATIONS), REQ_POST_NOTIFICATIONS)
                }
            } catch (_: Exception) {
            }
        }

        localServer = DownloadForegroundService.getOrCreateServer(applicationContext) { file, filename, mime ->
            try {
                val saved = saveBytesToConfiguredFolder(filename, mime) { out ->
                    FileInputStream(file).use { fis ->
                        val buf = ByteArray(65536)
                        while (true) {
                            val n = fis.read(buf)
                            if (n <= 0) break
                            out.write(buf, 0, n)
                        }
                    }
                }
                if (!filename.endsWith(".srt", true) && !filename.endsWith(".vtt", true)) {
                    runOnUiThread {
                        Toast.makeText(this@MainActivity, "İndirme tamamlandı: $saved", Toast.LENGTH_LONG).show()
                    }
                }
                saved
            } catch (_: Exception) {
                null
            }
        }
        val port = localServer.port

        rootContainer = FrameLayout(this).apply {
            setBackgroundColor(Color.BLACK)
            layoutParams = ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
            )
        }

        webView = WebView(this).apply {
            setBackgroundColor(Color.BLACK)
            layoutParams = FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
            )
        }

        val isTvDevice = detectTvDevice()
        val uaTag = if (isTvDevice) "OzgurceizleTV" else "OzgurceizleMobile"

        webView.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            mediaPlaybackRequiresUserGesture = false
            mixedContentMode = WebSettings.MIXED_CONTENT_ALWAYS_ALLOW
            allowFileAccess = true
            allowContentAccess = true
            useWideViewPort = true
            loadWithOverviewMode = true
            setSupportZoom(false)
            builtInZoomControls = false
            displayZoomControls = false
            setSupportMultipleWindows(true)
            javaScriptCanOpenWindowsAutomatically = true
            userAgentString = "$userAgentString $uaTag"
        }

        webView.addJavascriptInterface(AndroidAppBridge(), "OzgurceizleApp")

        webView.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(view: WebView?, request: WebResourceRequest?): Boolean {
                val uri = request?.url ?: return false
                val host = uri.host ?: ""
                if (host == "127.0.0.1" || host == "localhost") {
                    return false
                }
                if (uri.scheme == "http" || uri.scheme == "https") {
                    try {
                        startActivity(Intent(Intent.ACTION_VIEW, uri))
                    } catch (_: Exception) {
                    }
                    return true
                }
                return false
            }
        }

        webView.webChromeClient = object : WebChromeClient() {
            override fun onShowCustomView(view: View?, callback: CustomViewCallback?) {
                if (customView != null) {
                    callback?.onCustomViewHidden()
                    return
                }
                customView = view
                customViewCallback = callback
                savedOrientation = requestedOrientation
                if (!isTvDevice) {
                    requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
                }
                val overlay = FrameLayout(this@MainActivity).apply {
                    setBackgroundColor(Color.BLACK)
                    layoutParams = FrameLayout.LayoutParams(
                        ViewGroup.LayoutParams.MATCH_PARENT,
                        ViewGroup.LayoutParams.MATCH_PARENT
                    )
                    if (view != null) {
                        addView(
                            view,
                            FrameLayout.LayoutParams(
                                ViewGroup.LayoutParams.MATCH_PARENT,
                                ViewGroup.LayoutParams.MATCH_PARENT
                            )
                        )
                    }
                }
                customView = overlay
                rootContainer.addView(overlay)
                webView.visibility = View.GONE
                setImmersiveMode(true)
            }

            override fun onHideCustomView() {
                exitCustomFullscreen()
            }

            override fun onCreateWindow(
                view: WebView?,
                isDialog: Boolean,
                isUserGesture: Boolean,
                resultMsg: Message?
            ): Boolean {
                val href = view?.hitTestResult?.extra
                if (!href.isNullOrBlank() && (href.startsWith("http://") || href.startsWith("https://"))) {
                    try {
                        startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(href)))
                    } catch (_: Exception) {
                    }
                }
                return false
            }

            override fun onConsoleMessage(consoleMessage: ConsoleMessage?): Boolean {
                return true
            }
        }

        rootContainer.addView(webView)
        setContentView(rootContainer)

        webView.loadUrl("http://127.0.0.1:$port/")
    }

    @Deprecated("Deprecated in Java")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        if (requestCode == REQ_PICK_FOLDER) {
            if (resultCode == RESULT_OK && data?.data != null) {
                val treeUri = data.data!!
                try {
                    val takeFlags = (data.flags and
                        (Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION))
                    val finalFlags = if (takeFlags != 0) takeFlags
                    else Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION
                    contentResolver.takePersistableUriPermission(treeUri, finalFlags)
                } catch (_: Exception) {
                }
                val label = formatTreeUriLabel(treeUri)
                prefs.edit()
                    .putString(KEY_TREE_URI, treeUri.toString())
                    .putString(KEY_TREE_LABEL, label)
                    .apply()
                Toast.makeText(this, "Varsayılan klasör: $label", Toast.LENGTH_SHORT).show()
                notifyFolderChanged()
            } else {
                notifyFolderChanged()
            }
        }
    }

    private fun formatTreeUriLabel(uri: Uri): String {
        return try {
            val docId = DocumentsContract.getTreeDocumentId(uri)
            val parts = docId.split(":", limit = 2)
            val volume = parts.getOrNull(0) ?: ""
            val rel = parts.getOrNull(1)?.trim('/') ?: ""
            val rootName = when {
                volume.equals("primary", ignoreCase = true) -> "Dahili Depolama"
                volume.isNotBlank() -> "Depolama ($volume)"
                else -> "Seçili Klasör"
            }
            if (rel.isNotEmpty()) "$rootName / $rel" else rootName
        } catch (_: Exception) {
            uri.lastPathSegment ?: "Seçili Klasör"
        }
    }

    private fun hasValidPersistedTreePermission(uriStr: String?): Boolean {
        if (uriStr.isNullOrBlank()) return false
        return try {
            val target = Uri.parse(uriStr)
            contentResolver.persistedUriPermissions.any { perm ->
                perm.uri == target && perm.isWritePermission
            }
        } catch (_: Exception) {
            false
        }
    }

    private fun buildFolderJson(): String {
        val uriStr = prefs.getString(KEY_TREE_URI, null)
        val hasCustom = !uriStr.isNullOrBlank() && hasValidPersistedTreePermission(uriStr)
        val label = if (hasCustom) {
            prefs.getString(KEY_TREE_LABEL, null) ?: DEFAULT_FOLDER_LABEL
        } else {
            DEFAULT_FOLDER_LABEL
        }
        return JSONObject()
            .put("label", label)
            .put("isCustom", hasCustom)
            .put("uri", if (hasCustom) uriStr ?: "" else "")
            .toString()
    }

    private fun notifyFolderChanged() {
        val json = buildFolderJson()
        runOnUiThread {
            webView.evaluateJavascript(
                "window.dispatchEvent(new CustomEvent('ozgur:download-folder-changed', {detail: $json}));",
                null
            )
        }
    }

    private fun cookiePrefKey(providerId: String): String =
        "provider_cookie_${providerId.trim().lowercase()}"

    private fun uaPrefKey(providerId: String): String =
        "provider_ua_${providerId.trim().lowercase()}"

    private fun buildProviderSessionJson(providerId: String): String {
        val id = providerId.trim().lowercase()
        val cookie = prefs.getString(cookiePrefKey(id), "") ?: ""
        val ua = prefs.getString(uaPrefKey(id), "") ?: ""
        return JSONObject()
            .put("providerId", id)
            .put("cookie", cookie)
            .put("userAgent", ua)
            .toString()
    }

    private fun saveProviderSession(providerId: String, cookie: String, userAgent: String, notifyWeb: Boolean) {
        val id = providerId.trim().lowercase()
        val cleanCookie = cookie.trim()
        val cleanUa = userAgent.trim()
        val editor = prefs.edit()
        if (cleanCookie.isEmpty()) {
            editor.remove(cookiePrefKey(id)).remove(uaPrefKey(id))
        } else {
            editor.putString(cookiePrefKey(id), cleanCookie)
            if (cleanUa.isNotEmpty()) {
                editor.putString(uaPrefKey(id), cleanUa)
            }
        }
        editor.apply()
        if (notifyWeb) {
            val json = buildProviderSessionJson(id)
            runOnUiThread {
                webView.evaluateJavascript(
                    "window.dispatchEvent(new CustomEvent('ozgur:provider-session-updated', {detail: $json}));",
                    null
                )
            }
        }
    }

    private fun dp(v: Int): Int =
        TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, v.toFloat(), resources.displayMetrics).toInt()

    private fun mergeCookies(vararg rawLists: String?): String {
        val map = LinkedHashMap<String, String>()
        for (raw in rawLists) {
            if (raw.isNullOrBlank()) continue
            for (part in raw.split(';')) {
                val trimmed = part.trim()
                val eq = trimmed.indexOf('=')
                if (eq > 0) {
                    val name = trimmed.substring(0, eq).trim()
                    val value = trimmed.substring(eq + 1).trim()
                    if (name.isNotEmpty()) map[name] = value
                }
            }
        }
        return map.entries.joinToString("; ") { "${it.key}=${it.value}" }
    }

    private fun isCloudflareInterstitialTitle(title: String?): Boolean {
        val t = (title ?: "").trim()
        if (t.isEmpty()) return false
        return Regex("just a moment|attention required|bir dakika|checking your browser|cloudflare", RegexOption.IGNORE_CASE)
            .containsMatchIn(t)
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun openVerificationOverlay(providerId: String, targetUrl: String) {
        runOnUiThread {
            closeVerificationOverlay()
            val cleanProvider = providerId.trim().lowercase().ifEmpty { "hdfilmcehennemi" }
            val safeUrl = if (targetUrl.startsWith("http://") || targetUrl.startsWith("https://")) {
                targetUrl
            } else {
                "https://www.hdfilmcehennemi.nl/"
            }
            val targetHost = try {
                (Uri.parse(safeUrl).host ?: "").lowercase().removePrefix("www.")
            } catch (_: Exception) {
                "hdfilmcehennemi.nl"
            }

            val container = LinearLayout(this).apply {
                orientation = LinearLayout.VERTICAL
                setBackgroundColor(Color.parseColor("#0D1117"))
                isClickable = true
                isFocusable = true
                layoutParams = FrameLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT,
                    ViewGroup.LayoutParams.MATCH_PARENT
                )
            }

            val topBar = LinearLayout(this).apply {
                orientation = LinearLayout.HORIZONTAL
                gravity = Gravity.CENTER_VERTICAL
                setBackgroundColor(Color.parseColor("#161B22"))
                setPadding(dp(12), dp(10), dp(10), dp(10))
                layoutParams = LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT,
                    ViewGroup.LayoutParams.WRAP_CONTENT
                )
            }

            val titleCol = LinearLayout(this).apply {
                orientation = LinearLayout.VERTICAL
                layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f)
            }

            val titleText = TextView(this).apply {
                text = if (cleanProvider == "anizm") "Anizm.net Doğrulama" else "HDFilmCehennemi.nl Doğrulama"
                setTextColor(Color.WHITE)
                setTextSize(TypedValue.COMPLEX_UNIT_SP, 15f)
                setTypeface(null, Typeface.BOLD)
            }

            val statusText = TextView(this).apply {
                text = "Doğrulamayı tamamlayın — site açılınca otomatik kaydedilir"
                setTextColor(Color.parseColor("#9CA3AF"))
                setTextSize(TypedValue.COMPLEX_UNIT_SP, 11.5f)
            }
            verifyStatusView = statusText
            titleCol.addView(titleText)
            titleCol.addView(statusText)

            val wv = WebView(this).apply {
                setBackgroundColor(Color.parseColor("#0D1117"))
                layoutParams = LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT,
                    0,
                    1f
                )
            }

            // Share exact User-Agent with main WebView so cf_clearance works for both OkHttp API requests and <img> posters
            wv.settings.apply {
                javaScriptEnabled = true
                domStorageEnabled = true
                useWideViewPort = true
                loadWithOverviewMode = true
                mixedContentMode = WebSettings.MIXED_CONTENT_ALWAYS_ALLOW
                setSupportZoom(true)
                builtInZoomControls = true
                displayZoomControls = false
                userAgentString = webView.settings.userAgentString
            }

            val cm = CookieManager.getInstance()
            cm.setAcceptCookie(true)
            cm.setAcceptThirdPartyCookies(wv, true)

            var captured = false
            val captureAndClose = fun(force: Boolean): Boolean {
                if (captured) return true
                val currentUrl = wv.url ?: safeUrl
                val cookie = mergeCookies(
                    cm.getCookie(safeUrl),
                    cm.getCookie("https://$targetHost/"),
                    cm.getCookie("https://www.$targetHost/"),
                    cm.getCookie(currentUrl)
                )
                val hasCfClearance = cookie.contains("cf_clearance=")
                val pageTitle = wv.title ?: ""
                val currentHost = try {
                    (Uri.parse(currentUrl).host ?: "").lowercase().removePrefix("www.")
                } catch (_: Exception) {
                    ""
                }
                val onTargetSite = currentHost == targetHost || currentHost.endsWith(".$targetHost")
                val pageReady = onTargetSite && !isCloudflareInterstitialTitle(pageTitle) && (hasCfClearance || (force && cookie.isNotBlank()))

                if (!pageReady) {
                    if (force) {
                        Toast.makeText(
                            this,
                            "Site henüz tam açılmadı. Doğrulamayı tamamlayıp ana sayfa yüklenince tekrar deneyin.",
                            Toast.LENGTH_LONG
                        ).show()
                    }
                    return false
                }
                captured = true
                try {
                    cm.flush()
                } catch (_: Exception) {
                }
                val exactUa = wv.settings.userAgentString ?: ""
                saveProviderSession(cleanProvider, cookie, exactUa, true)
                closeVerificationOverlay()
                val siteName = if (cleanProvider == "anizm") "Anizm.net" else "HDFilmCehennemi.nl"
                Toast.makeText(
                    this,
                    "$siteName oturumu kaydedildi! Veriler yenileniyor...",
                    Toast.LENGTH_LONG
                ).show()
                return true
            }

            val saveBtn = Button(this).apply {
                text = "Kaydet"
                isAllCaps = false
                setTextColor(Color.WHITE)
                setBackgroundColor(Color.parseColor("#238636"))
                setPadding(dp(12), dp(6), dp(12), dp(6))
                layoutParams = LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.WRAP_CONTENT,
                    ViewGroup.LayoutParams.WRAP_CONTENT
                ).apply { marginEnd = dp(6) }
                setOnClickListener { captureAndClose(true) }
            }

            val closeBtn = Button(this).apply {
                text = "Kapat"
                isAllCaps = false
                setTextColor(Color.WHITE)
                setBackgroundColor(Color.parseColor("#30363D"))
                setPadding(dp(12), dp(6), dp(12), dp(6))
                layoutParams = LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.WRAP_CONTENT,
                    ViewGroup.LayoutParams.WRAP_CONTENT
                )
                setOnClickListener { closeVerificationOverlay() }
            }

            topBar.addView(titleCol)
            topBar.addView(saveBtn)
            topBar.addView(closeBtn)

            wv.webViewClient = object : WebViewClient() {
                override fun shouldOverrideUrlLoading(view: WebView?, request: WebResourceRequest?): Boolean {
                    if (request?.isForMainFrame == false) return false
                    val reqUri = request?.url ?: return false
                    val host = (reqUri.host ?: "").lowercase()
                    if (
                        host == targetHost ||
                        host.endsWith(".$targetHost") ||
                        host.contains("cloudflare") ||
                        host.contains("challenges.cloudflare.com")
                    ) {
                        return false
                    }
                    // Block unrelated ad/popup redirects while keeping verification inside the overlay
                    return true
                }

                override fun onPageFinished(view: WebView?, finishedUrl: String?) {
                    super.onPageFinished(view, finishedUrl)
                    val title = view?.title ?: ""
                    if (isCloudflareInterstitialTitle(title)) {
                        verifyStatusView?.text = "Cloudflare doğrulaması bekleniyor..."
                    } else if (!title.isNullOrBlank()) {
                        verifyStatusView?.text = "Sayfa yüklendi: ${title.take(40)}"
                    }
                    // Auto-save as soon as the user finishes Cloudflare verification and the target site loads
                    captureAndClose(false)
                }
            }

            wv.webChromeClient = object : WebChromeClient() {
                override fun onConsoleMessage(consoleMessage: ConsoleMessage?): Boolean = true
            }

            container.addView(topBar)
            container.addView(wv)

            verifyOverlay = container
            verifyWebView = wv
            rootContainer.addView(container)
            wv.loadUrl(safeUrl)
        }
    }

    private fun closeVerificationOverlay() {
        runOnUiThread {
            val ov = verifyOverlay
            val wv = verifyWebView
            verifyOverlay = null
            verifyWebView = null
            verifyStatusView = null
            if (ov != null) {
                try {
                    rootContainer.removeView(ov)
                } catch (_: Exception) {
                }
            }
            if (wv != null) {
                try {
                    wv.stopLoading()
                    wv.destroy()
                } catch (_: Exception) {
                }
            }
        }
    }

    private fun detectTvDevice(): Boolean {
        val uiModeManager = getSystemService(UI_MODE_SERVICE) as? UiModeManager
        if (uiModeManager?.currentModeType == Configuration.UI_MODE_TYPE_TELEVISION) return true
        return packageManager.hasSystemFeature(PackageManager.FEATURE_LEANBACK)
    }

    private fun exitCustomFullscreen() {
        val view = customView ?: return
        rootContainer.removeView(view)
        customView = null
        webView.visibility = View.VISIBLE
        customViewCallback?.onCustomViewHidden()
        customViewCallback = null
        requestedOrientation = savedOrientation
        setImmersiveMode(false)
    }

    @Suppress("DEPRECATION")
    private fun setImmersiveMode(enabled: Boolean) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            val controller = window.insetsController ?: return
            if (enabled) {
                controller.hide(WindowInsets.Type.statusBars() or WindowInsets.Type.navigationBars())
                controller.systemBarsBehavior = WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
            } else {
                controller.show(WindowInsets.Type.statusBars() or WindowInsets.Type.navigationBars())
            }
        } else {
            window.decorView.systemUiVisibility = if (enabled) {
                (View.SYSTEM_UI_FLAG_FULLSCREEN
                    or View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                    or View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY)
            } else {
                View.SYSTEM_UI_FLAG_VISIBLE
            }
        }
    }

    @Deprecated("Deprecated in Java")
    override fun onBackPressed() {
        if (verifyOverlay != null) {
            if (verifyWebView?.canGoBack() == true) {
                verifyWebView?.goBack()
            } else {
                closeVerificationOverlay()
            }
            return
        }
        if (customView != null) {
            exitCustomFullscreen()
            return
        }
        webView.evaluateJavascript(
            "(function(){ if (document.fullscreenElement) { document.exitFullscreen().catch(function(){}); return 'handled'; } if (window.__ozOnBackPress && window.__ozOnBackPress()) return 'handled'; return 'exit'; })()"
        ) { result ->
            if (result != "\"handled\"") {
                if (webView.canGoBack()) {
                    webView.goBack()
                } else {
                    finish()
                }
            }
        }
    }

    override fun onResume() {
        super.onResume()
        webView.onResume()
    }

    override fun onPause() {
        webView.onPause()
        super.onPause()
    }

    override fun onDestroy() {
        closeVerificationOverlay()
        try {
            webView.destroy()
        } catch (_: Exception) {
        }
        // Keep shared LocalServer alive so active/paused background downloads continue uninterrupted!
        super.onDestroy()
    }

    private fun saveBytesToConfiguredFolder(
        filename: String,
        mimeType: String,
        bytesProvider: (java.io.OutputStream) -> Unit
    ): String {
        val safeName = filename.replace(Regex("""[<>:"/\\|?*\x00-\x1f]"""), "_").trim().ifEmpty { "ozgurceizle.mp4" }

        // 1. If the user selected a custom SAF folder, save directly into that folder
        val customTreeUriStr = prefs.getString(KEY_TREE_URI, null)
        if (!customTreeUriStr.isNullOrBlank()) {
            try {
                val treeUri = Uri.parse(customTreeUriStr)
                val docId = DocumentsContract.getTreeDocumentId(treeUri)
                val parentDocUri = DocumentsContract.buildDocumentUriUsingTree(treeUri, docId)
                val createdUri = try {
                    DocumentsContract.createDocument(contentResolver, parentDocUri, mimeType, safeName)
                } catch (_: Exception) {
                    DocumentsContract.createDocument(contentResolver, parentDocUri, "application/octet-stream", safeName)
                }
                if (createdUri != null) {
                    contentResolver.openOutputStream(createdUri, "w")?.use { out ->
                        bytesProvider(out)
                    }
                    val folderLabel = prefs.getString(KEY_TREE_LABEL, "Seçili Klasör") ?: "Seçili Klasör"
                    return "$folderLabel / $safeName"
                }
            } catch (_: Exception) {
                // Fall back to default Downloads folder if permission was revoked
            }
        }

        // 2. Default: Public Downloads/OzgurceIzle via MediaStore (API 29+) or external downloads dir
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            val insertWithMime = fun(m: String): Uri? {
                val values = ContentValues().apply {
                    put(MediaStore.Downloads.DISPLAY_NAME, safeName)
                    put(MediaStore.Downloads.MIME_TYPE, m)
                    put(MediaStore.Downloads.RELATIVE_PATH, "${Environment.DIRECTORY_DOWNLOADS}/OzgurceIzle")
                }
                return try {
                    contentResolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values)
                } catch (_: Exception) {
                    null
                }
            }
            val uri = insertWithMime(mimeType) ?: insertWithMime("application/octet-stream")
                ?: throw RuntimeException("Downloads klasörüne yazılamadı")
            contentResolver.openOutputStream(uri)?.use { out -> bytesProvider(out) }
            "İndirilenler / OzgurceIzle / $safeName"
        } else {
            val dir = File(
                getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS) ?: filesDir,
                "OzgurceIzle"
            ).apply { mkdirs() }
            val outFile = File(dir, safeName)
            FileOutputStream(outFile).use { out -> bytesProvider(out) }
            outFile.absolutePath
        }
    }

    inner class AndroidAppBridge {
        @JavascriptInterface
        fun getVersion(): String = "2.3.0-android"

        @JavascriptInterface
        fun getProviderSession(providerId: String): String = buildProviderSessionJson(providerId)

        @JavascriptInterface
        fun setProviderSession(providerId: String, cookie: String, userAgent: String) {
            saveProviderSession(providerId, cookie, userAgent, false)
        }

        @JavascriptInterface
        fun clearProviderSession(providerId: String) {
            saveProviderSession(providerId, "", "", true)
            runOnUiThread {
                try {
                    CookieManager.getInstance().removeAllCookies(null)
                    CookieManager.getInstance().flush()
                } catch (_: Exception) {
                }
            }
        }

        @JavascriptInterface
        fun openProviderVerification(providerId: String, url: String): Boolean {
            openVerificationOverlay(providerId, url)
            return true
        }

        @JavascriptInterface
        fun getSeyirTurkSession(): String = prefs.getString(KEY_SEYIRTURK_SESSION, "") ?: ""

        @JavascriptInterface
        fun setSeyirTurkSession(sessionJson: String) {
            val clean = sessionJson.trim()
            if (clean.isEmpty()) {
                prefs.edit().remove(KEY_SEYIRTURK_SESSION).apply()
            } else {
                prefs.edit().putString(KEY_SEYIRTURK_SESSION, clean).apply()
            }
        }

        @JavascriptInterface
        fun clearSeyirTurkSession() {
            prefs.edit().remove(KEY_SEYIRTURK_SESSION).apply()
        }

        @JavascriptInterface
        fun exitApp() {
            runOnUiThread { finish() }
        }

        @JavascriptInterface
        fun getDownloadFolder(): String = buildFolderJson()

        @JavascriptInterface
        fun pickDownloadFolder(): Boolean {
            runOnUiThread {
                try {
                    val intent = Intent(Intent.ACTION_OPEN_DOCUMENT_TREE).apply {
                        addFlags(
                            Intent.FLAG_GRANT_READ_URI_PERMISSION
                                or Intent.FLAG_GRANT_WRITE_URI_PERMISSION
                                or Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION
                                or Intent.FLAG_GRANT_PREFIX_URI_PERMISSION
                        )
                    }
                    startActivityForResult(intent, REQ_PICK_FOLDER)
                } catch (_: Exception) {
                    Toast.makeText(
                        this@MainActivity,
                        "Bu cihazda sistem klasör seçici açılamadı; varsayılan İndirilenler klasörü kullanılacak.",
                        Toast.LENGTH_LONG
                    ).show()
                }
            }
            return true
        }

        @JavascriptInterface
        fun resetDownloadFolder(): String {
            prefs.edit().remove(KEY_TREE_URI).remove(KEY_TREE_LABEL).apply()
            notifyFolderChanged()
            return buildFolderJson()
        }

        @JavascriptInterface
        fun saveFile(filename: String, contents: String): String {
            return try {
                val saved = saveBytesToConfiguredFolder(filename, "application/json") { out ->
                    out.write(contents.toByteArray(Charsets.UTF_8))
                }
                runOnUiThread {
                    Toast.makeText(this@MainActivity, "Kaydedildi: $saved", Toast.LENGTH_SHORT).show()
                }
                saved
            } catch (_: Exception) {
                ""
            }
        }

        @JavascriptInterface
        fun saveDownloadToDevice(downloadId: String, filename: String): String {
            return try {
                val srcFile = localServer.getDownloadFile(downloadId) ?: return ""
                val mime = if (srcFile.extension.equals("ts", true)) "video/mp2t" else "video/mp4"
                val finalName = if (filename.contains('.')) filename else "$filename.${srcFile.extension.ifEmpty { "mp4" }}"
                val saved = saveBytesToConfiguredFolder(finalName, mime) { out ->
                    FileInputStream(srcFile).use { fis ->
                        val buf = ByteArray(65536)
                        while (true) {
                            val n = fis.read(buf)
                            if (n <= 0) break
                            out.write(buf, 0, n)
                        }
                    }
                }
                runOnUiThread {
                    Toast.makeText(this@MainActivity, "Klasöre kaydedildi: $saved", Toast.LENGTH_LONG).show()
                }
                saved
            } catch (_: Exception) {
                ""
            }
        }
    }
}
