package com.ozgurceizle.app

import android.content.Context
import android.os.Environment
import okhttp3.Dispatcher
import okhttp3.Dns
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import okhttp3.MediaType.Companion.toMediaTypeOrNull
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.FileOutputStream
import java.io.InputStream
import java.io.OutputStream
import java.io.RandomAccessFile
import java.net.Inet4Address
import java.net.InetAddress
import java.net.NetworkInterface
import java.net.ServerSocket
import java.net.Socket
import java.net.URI
import java.net.URLDecoder
import java.net.URLEncoder
import java.nio.ByteBuffer
import java.nio.charset.StandardCharsets
import java.security.SecureRandom
import java.util.UUID
import java.util.concurrent.Callable
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import javax.crypto.Cipher
import javax.crypto.spec.IvParameterSpec
import javax.crypto.spec.SecretKeySpec

class LocalServer(
    private val context: Context,
    private val onAutoSaveDownload: ((File, String, String) -> String?)? = null
) {
    companion object {
        private const val CHROME_UA =
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
    }

    private val running = AtomicBoolean(false)
    private var serverSocket: ServerSocket? = null
    private val pool = Executors.newCachedThreadPool()
    private val downloadPool = Executors.newFixedThreadPool(4)
    private val segmentPool = Executors.newFixedThreadPool(12)
    private val random = SecureRandom()

    var port: Int = 0
        private set

    private val dohBootstrapClient: OkHttpClient = OkHttpClient.Builder()
        .connectTimeout(4, TimeUnit.SECONDS)
        .readTimeout(4, TimeUnit.SECONDS)
        .build()

    private val dnsCache = ConcurrentHashMap<String, Pair<Long, List<InetAddress>>>()

    private val dohDns = object : Dns {
        override fun lookup(hostname: String): List<InetAddress> {
            val lower = hostname.lowercase().trim()
            if (lower == "localhost" || lower == "127.0.0.1" || lower == "1.1.1.1" || lower == "8.8.8.8" ||
                Regex("""^\d{1,3}(\.\d{1,3}){3}$""").matches(lower) || lower.contains(':')
            ) {
                return Dns.SYSTEM.lookup(hostname)
            }
            val now = System.currentTimeMillis()
            val cached = dnsCache[lower]
            if (cached != null && now - cached.first < 10 * 60_000L && cached.second.isNotEmpty()) {
                return cached.second
            }
            // Query Cloudflare 1.1.1.1 then Google 8.8.8.8 over HTTPS (bypasses ISP/BTK DNS blocks)
            val endpoints = listOf(
                "https://1.1.1.1/dns-query?name=${URLEncoder.encode(lower, "UTF-8")}&type=A",
                "https://8.8.8.8/resolve?name=${URLEncoder.encode(lower, "UTF-8")}&type=A"
            )
            for (ep in endpoints) {
                try {
                    val req = Request.Builder()
                        .url(ep)
                        .header("Accept", "application/dns-json")
                        .build()
                    dohBootstrapClient.newCall(req).execute().use { resp ->
                        if (!resp.isSuccessful) return@use
                        val body = resp.body?.string() ?: return@use
                        val json = JSONObject(body)
                        val answers = json.optJSONArray("Answer") ?: return@use
                        val ips = ArrayList<InetAddress>()
                        for (i in 0 until answers.length()) {
                            val ans = answers.optJSONObject(i) ?: continue
                            if (ans.optInt("type", 0) == 1) {
                                val data = ans.optString("data", "").trim()
                                if (data.isNotEmpty()) {
                                    try {
                                        ips.add(InetAddress.getByName(data))
                                    } catch (_: Exception) {
                                    }
                                }
                            }
                        }
                        if (ips.isNotEmpty()) {
                            dnsCache[lower] = now to ips
                            return ips
                        }
                    }
                } catch (_: Exception) {
                }
            }
            return Dns.SYSTEM.lookup(hostname)
        }
    }

    private fun createDispatcher(): Dispatcher = Dispatcher().apply {
        maxRequests = 128
        maxRequestsPerHost = 32
    }

    private val httpClient: OkHttpClient = OkHttpClient.Builder()
        .dns(dohDns)
        .dispatcher(createDispatcher())
        .connectTimeout(12, TimeUnit.SECONDS)
        .readTimeout(18, TimeUnit.SECONDS)
        .writeTimeout(18, TimeUnit.SECONDS)
        .followRedirects(true)
        .followSslRedirects(true)
        .build()

    private val noRedirectClient: OkHttpClient = httpClient.newBuilder()
        .followRedirects(false)
        .followSslRedirects(false)
        .build()

    private val streamClient: OkHttpClient = OkHttpClient.Builder()
        .dns(dohDns)
        .dispatcher(createDispatcher())
        .connectTimeout(15, TimeUnit.SECONDS)
        .readTimeout(40, TimeUnit.SECONDS)
        .writeTimeout(40, TimeUnit.SECONDS)
        .followRedirects(true)
        .followSslRedirects(true)
        .build()

    private val downloadDir: File by lazy {
        val base = context.getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS) ?: context.filesDir
        File(base, "ozgur-offline").apply { mkdirs() }
    }

    private val indexFile: File by lazy { File(downloadDir, "downloads-index.json") }

    private data class RemoteSession(
        val pin: String,
        val clients: CopyOnWriteArrayList<OutputStream> = CopyOnWriteArrayList()
    )

    private data class RoomMessage(val id: String, val sender: String, val text: String, val at: Long)

    private class WatchRoom(
        val code: String,
        @Volatile var title: String,
        @Volatile var mediaUrl: String,
        @Volatile var streamUrl: String,
        @Volatile var poster: String,
        @Volatile var playing: Boolean = false,
        @Volatile var position: Double = 0.0,
        @Volatile var updatedAt: Long = System.currentTimeMillis(),
        val host: String
    ) {
        val messages = CopyOnWriteArrayList<RoomMessage>()
        val clients = CopyOnWriteArrayList<OutputStream>()
    }

    private class DownloadEntry(
        val id: String,
        val title: String,
        @Volatile var file: File,
        val deleteAfterWatch: Boolean,
        val saveToDevice: Boolean,
        val quality: String?,
        @Volatile var connections: Int,
        val createdAt: Long = System.currentTimeMillis(),
        @Volatile var status: String = "downloading",
        @Volatile var bytesDownloaded: Long = 0L,
        @Volatile var totalBytes: Long? = null,
        @Volatile var totalSegments: Int = 1,
        @Volatile var completedSegments: Int = 0,
        @Volatile var chunkProgress: DoubleArray = DoubleArray(0),
        @Volatile var progress: Double = 0.0,
        @Volatile var error: String? = null,
        @Volatile var note: String? = null,
        @Volatile var savedPath: String? = null,
        @Volatile var speedBps: Double = 0.0,
        @Volatile var etaSec: Long? = null,
        val cancelled: AtomicBoolean = AtomicBoolean(false),
        @Volatile var lastSampleAt: Long = System.currentTimeMillis(),
        @Volatile var lastSampleBytes: Long = 0L
    )

    private val remoteSessions = ConcurrentHashMap<String, RemoteSession>()
    private val watchRooms = ConcurrentHashMap<String, WatchRoom>()
    private val downloadJobs = ConcurrentHashMap<String, DownloadEntry>()

    @Volatile
    private var transferCode: String? = null
    @Volatile
    private var transferPayload: String? = null

    init {
        loadSavedDownloadsIndex()
    }

    fun start(): Int {
        if (running.getAndSet(true)) return port
        val ss = ServerSocket(0)
        ss.reuseAddress = true
        serverSocket = ss
        port = ss.localPort
        pool.execute {
            while (running.get()) {
                try {
                    val sock = ss.accept()
                    pool.execute { handleSocket(sock) }
                } catch (_: Exception) {
                    if (!running.get()) break
                }
            }
        }
        return port
    }

    fun stop() {
        running.set(false)
        try {
            serverSocket?.close()
        } catch (_: Exception) {
        }
        pool.shutdownNow()
        downloadPool.shutdownNow()
        segmentPool.shutdownNow()
    }

    fun getDownloadFile(id: String): File? {
        val entry = downloadJobs[id] ?: return null
        return if (entry.file.exists()) entry.file else null
    }

    @Synchronized
    private fun saveDownloadsIndex() {
        try {
            val arr = JSONArray()
            for (entry in downloadJobs.values.sortedByDescending { it.createdAt }) {
                if (entry.status == "completed" && entry.file.exists()) {
                    arr.put(serializeJob(entry))
                }
            }
            indexFile.writeText(arr.toString(), StandardCharsets.UTF_8)
        } catch (_: Exception) {
        }
    }

    private fun loadSavedDownloadsIndex() {
        try {
            if (!indexFile.exists()) return
            val arr = JSONArray(indexFile.readText(StandardCharsets.UTF_8))
            for (i in 0 until arr.length()) {
                val o = arr.optJSONObject(i) ?: continue
                val id = o.optString("id", "")
                if (id.isBlank()) continue
                val filePath = o.optString("filePath", "")
                if (filePath.isBlank()) continue
                val file = File(filePath)
                if (!file.exists()) continue
                val entry = DownloadEntry(
                    id = id,
                    title = o.optString("title", "Video"),
                    file = file,
                    deleteAfterWatch = o.optBoolean("deleteAfterWatch", false),
                    saveToDevice = true,
                    quality = o.optString("quality", "").takeIf { it.isNotBlank() },
                    connections = o.optInt("connections", 4),
                    createdAt = o.optLong("createdAt", file.lastModified()),
                    status = "completed",
                    bytesDownloaded = file.length(),
                    totalBytes = file.length(),
                    totalSegments = o.optInt("totalSegments", 1),
                    completedSegments = o.optInt("totalSegments", 1),
                    progress = 1.0,
                    note = o.optString("note", "").takeIf { it.isNotBlank() },
                    savedPath = o.optString("savedPath", "").takeIf { it.isNotBlank() }
                )
                downloadJobs[id] = entry
            }
        } catch (_: Exception) {
        }
    }

    private fun getLanIpAddress(): String {
        try {
            val interfaces = NetworkInterface.getNetworkInterfaces()
            while (interfaces.hasMoreElements()) {
                val iface = interfaces.nextElement()
                if (!iface.isUp || iface.isLoopback) continue
                val addrs = iface.inetAddresses
                while (addrs.hasMoreElements()) {
                    val addr = addrs.nextElement()
                    if (addr is Inet4Address && !addr.isLoopbackAddress) {
                        val ip = addr.hostAddress ?: continue
                        if (!ip.startsWith("169.254.")) return ip
                    }
                }
            }
        } catch (_: Exception) {
        }
        return "127.0.0.1"
    }

    private data class HttpRequest(
        val method: String,
        val rawTarget: String,
        val path: String,
        val query: Map<String, String>,
        val headers: Map<String, String>,
        val body: ByteArray
    )

    private fun readLineRaw(input: InputStream): String? {
        val baos = ByteArrayOutputStream()
        var b = input.read()
        if (b == -1) return null
        while (b != -1) {
            if (b == '\n'.code) break
            if (b != '\r'.code) baos.write(b)
            b = input.read()
        }
        return baos.toString("UTF-8")
    }

    private fun parseRequest(input: InputStream): HttpRequest? {
        val requestLine = readLineRaw(input) ?: return null
        if (requestLine.isBlank()) return null
        val parts = requestLine.split(" ")
        if (parts.size < 2) return null
        val method = parts[0].uppercase()
        val rawTarget = parts[1]

        val headers = HashMap<String, String>()
        while (true) {
            val line = readLineRaw(input) ?: break
            if (line.isEmpty()) break
            val idx = line.indexOf(':')
            if (idx > 0) {
                headers[line.substring(0, idx).trim().lowercase()] = line.substring(idx + 1).trim()
            }
        }

        val contentLength = headers["content-length"]?.toIntOrNull() ?: 0
        val body = if (contentLength > 0 && contentLength <= 16 * 1024 * 1024) {
            val buf = ByteArray(contentLength)
            var read = 0
            while (read < contentLength) {
                val n = input.read(buf, read, contentLength - read)
                if (n <= 0) break
                read += n
            }
            if (read == contentLength) buf else buf.copyOf(read)
        } else {
            ByteArray(0)
        }

        val qIdx = rawTarget.indexOf('?')
        val path = if (qIdx >= 0) rawTarget.substring(0, qIdx) else rawTarget
        val query = HashMap<String, String>()
        if (qIdx >= 0 && qIdx + 1 < rawTarget.length) {
            for (pair in rawTarget.substring(qIdx + 1).split('&')) {
                if (pair.isEmpty()) continue
                val eq = pair.indexOf('=')
                val k = URLDecoder.decode(if (eq >= 0) pair.substring(0, eq) else pair, "UTF-8")
                val v = if (eq >= 0) URLDecoder.decode(pair.substring(eq + 1), "UTF-8") else ""
                query[k] = v
            }
        }
        return HttpRequest(method, rawTarget, path, query, headers, body)
    }

    private fun handleSocket(socket: Socket) {
        var keepOpenForSse = false
        try {
            socket.soTimeout = 30000
            val input = socket.getInputStream()
            val out = socket.getOutputStream()
            val req = parseRequest(input) ?: return

            if (req.method == "OPTIONS") {
                sendResponse(out, 204, "text/plain", ByteArray(0))
                return
            }

            when {
                req.path == "/_native/fetch" && req.method == "POST" -> {
                    if (!socket.inetAddress.isLoopbackAddress) {
                        sendText(out, 403, "Forbidden")
                        return
                    }
                    handleNativeFetch(req, out)
                }

                req.path == "/api/ozgur/hls-proxy" && req.method == "GET" -> handleHlsProxy(req, out)
                req.path == "/api/ozgur/proxy" && req.method == "GET" -> handleGenericProxy(req, out)
                req.path == "/api/ozgur/download" && req.method == "GET" -> handleFastDownload(req, out)
                req.path == "/api/ozgur/downloads/options" && req.method == "POST" -> handleDownloadOptions(req, out)
                req.path == "/api/ozgur/downloads/start" && req.method == "POST" -> handleDownloadStart(req, out)
                req.path == "/api/ozgur/downloads" && req.method == "GET" -> handleDownloadList(out)
                req.path == "/api/ozgur/downloads/cancel" && req.method == "POST" -> handleDownloadCancel(req, out)
                req.path == "/api/ozgur/downloads/delete" && req.method == "POST" -> handleDownloadDelete(req, out)
                req.path == "/api/ozgur/downloads/play" && req.method == "POST" -> handleDownloadPlay(req, out)
                req.path.startsWith("/api/ozgur/downloads/file/") && req.method == "GET" -> {
                    val id = URLDecoder.decode(req.path.removePrefix("/api/ozgur/downloads/file/"), "UTF-8")
                    handleServeDownloadFile(req, out, id)
                }

                req.path == "/api/ozgur/remote/start" && req.method == "POST" -> handleRemoteStart(out)
                req.path == "/api/ozgur/remote/stop" && req.method == "POST" -> handleRemoteStop(req, out)
                req.path == "/api/ozgur/remote/events" && req.method == "GET" -> {
                    keepOpenForSse = true
                    socket.soTimeout = 0
                    handleRemoteEvents(req, out)
                }
                req.path == "/api/ozgur/remote/send" && req.method == "POST" -> handleRemoteSend(req, out)

                req.path == "/api/ozgur/rooms" && req.method == "POST" -> handleRoomCreate(req, out)
                req.path.startsWith("/api/ozgur/rooms/") -> {
                    val tail = req.path.removePrefix("/api/ozgur/rooms/")
                    val segs = tail.split('/')
                    val code = URLDecoder.decode(segs[0], "UTF-8").uppercase()
                    when {
                        segs.size == 1 && req.method == "GET" -> handleRoomGet(code, out)
                        segs.size == 2 && segs[1] == "events" && req.method == "GET" -> {
                            keepOpenForSse = true
                            socket.soTimeout = 0
                            handleRoomEvents(code, out)
                        }
                        segs.size == 2 && segs[1] == "sync" && req.method == "POST" -> handleRoomSync(code, req, out)
                        segs.size == 2 && segs[1] == "chat" && req.method == "POST" -> handleRoomChat(code, req, out)
                        else -> sendText(out, 404, "Not found")
                    }
                }

                req.path == "/api/ozgur/transfer/receive-start" && req.method == "POST" -> handleTransferStart(out)
                req.path == "/api/ozgur/transfer/receive-poll" && req.method == "GET" -> handleTransferPoll(out)
                req.path == "/api/ozgur/transfer/receive-stop" && req.method == "POST" -> {
                    transferCode = null
                    transferPayload = null
                    sendJson(out, 200, JSONObject().put("ok", true).toString())
                }
                req.path == "/api/ozgur/transfer/send" && req.method == "POST" -> handleTransferSend(req, out)

                req.method == "GET" || req.method == "HEAD" -> handleStaticAsset(req, out)
                else -> sendText(out, 404, "Not Found")
            }
        } catch (_: Exception) {
        } finally {
            if (!keepOpenForSse) {
                try {
                    socket.close()
                } catch (_: Exception) {
                }
            }
        }
    }

    private fun handleNativeFetch(req: HttpRequest, out: OutputStream) {
        try {
            val payload = JSONObject(String(req.body, StandardCharsets.UTF_8))
            val url = payload.optString("url", "").trim()
            if (!url.startsWith("http://") && !url.startsWith("https://")) {
                sendText(out, 400, "Geçersiz URL")
                return
            }
            val method = payload.optString("method", "GET").uppercase()
            val followRedirects = payload.optBoolean("followRedirects", true)
            val headersJson = payload.optJSONObject("headers")
            val bodyStr = if (payload.has("body") && !payload.isNull("body")) payload.optString("body") else null

            val rb = Request.Builder().url(url)
            var hasUa = false
            var contentType: String? = null
            if (headersJson != null) {
                val keys = headersJson.keys()
                while (keys.hasNext()) {
                    val k = keys.next()
                    val v = headersJson.optString(k, "")
                    if (k.equals("user-agent", true)) hasUa = true
                    if (k.equals("content-type", true)) contentType = v
                    if (!k.equals("host", true) && !k.equals("content-length", true) && !k.equals("accept-encoding", true)) {
                        try {
                            rb.header(k, v)
                        } catch (_: Exception) {
                        }
                    }
                }
            }
            if (!hasUa) rb.header("User-Agent", CHROME_UA)

            when (method) {
                "GET" -> rb.get()
                "HEAD" -> rb.head()
                else -> {
                    val mediaType = (contentType ?: "application/json; charset=utf-8").toMediaTypeOrNull()
                    rb.method(method, (bodyStr ?: "").toRequestBody(mediaType))
                }
            }

            val baseClient = if (followRedirects) httpClient else noRedirectClient
            val reqTimeoutMs = payload.optLong("timeoutMs", 18000L).coerceIn(4000L, 35000L)
            val client = if (reqTimeoutMs > 18000L) {
                baseClient.newBuilder()
                    .readTimeout(reqTimeoutMs, TimeUnit.MILLISECONDS)
                    .writeTimeout(reqTimeoutMs, TimeUnit.MILLISECONDS)
                    .build()
            } else {
                baseClient
            }
            client.newCall(rb.build()).execute().use { resp ->
                val respHeaders = JSONObject()
                val multi = resp.headers.toMultimap()
                for ((k, vals) in multi) {
                    val arr = JSONArray()
                    for (v in vals) arr.put(v)
                    respHeaders.put(k.lowercase(), arr)
                }
                val bodyText = resp.body?.string() ?: ""
                val resJson = JSONObject()
                    .put("status", resp.code)
                    .put("ok", resp.isSuccessful)
                    .put("finalUrl", resp.request.url.toString())
                    .put("headers", respHeaders)
                    .put("bodyText", bodyText)
                sendJson(out, 200, resJson.toString())
            }
        } catch (e: Exception) {
            sendText(out, 502, e.message ?: "Ağ hatası")
        }
    }

    private fun buildUpstreamRequest(
        url: String,
        ref: String,
        rangeHeader: String? = null,
        includeOrigin: Boolean = true,
        cookie: String = ""
    ): Request {
        val rb = Request.Builder()
            .url(url)
            .header("User-Agent", CHROME_UA)
            .header("Accept", "*/*")
        if (ref.startsWith("http://") || ref.startsWith("https://")) {
            rb.header("Referer", ref)
            if (includeOrigin) {
                try {
                    val u = URI(ref)
                    val origin = buildString {
                        append(u.scheme).append("://").append(u.host)
                        if (u.port > 0) append(":").append(u.port)
                    }
                    rb.header("Origin", origin)
                } catch (_: Exception) {
                }
            }
        }
        if (cookie.isNotBlank()) {
            rb.header("Cookie", cookie)
        }
        if (!rangeHeader.isNullOrBlank()) {
            rb.header("Range", rangeHeader)
        }
        return rb.build()
    }

    private fun resolveUrlSafe(baseUrl: String, relative: String): String {
        val clean = relative.trim()
        if (clean.startsWith("http://") || clean.startsWith("https://")) return clean
        if (clean.startsWith("//")) {
            val scheme = if (baseUrl.startsWith("http://")) "http:" else "https:"
            return "$scheme$clean"
        }
        val okResolved = baseUrl.toHttpUrlOrNull()?.resolve(clean)?.toString()
        if (!okResolved.isNullOrBlank()) return okResolved
        return try {
            URI(baseUrl).resolve(clean).toString()
        } catch (_: Exception) {
            clean
        }
    }

    private fun wrapProxyTarget(targetUrl: String, ref: String, ck: String): String {
        if (ref.isBlank() && ck.isBlank()) return targetUrl
        val sb = StringBuilder("/api/ozgur/hls-proxy?")
        if (ref.isNotBlank()) sb.append("ref=").append(URLEncoder.encode(ref, "UTF-8")).append("&")
        if (ck.isNotBlank()) sb.append("ck=").append(URLEncoder.encode(ck, "UTF-8")).append("&")
        sb.append("url=").append(URLEncoder.encode(targetUrl, "UTF-8"))
        return sb.toString()
    }

    private fun fetchBytesWithRetry(url: String, ref: String, retries: Int = 5, cookie: String = ""): ByteArray {
        var lastErr: Exception? = null
        val maxAttempts = retries.coerceAtLeast(1)
        for (attempt in 0 until maxAttempts) {
            val useRef = if (attempt == maxAttempts - 1 && maxAttempts >= 4) "" else ref
            val includeOrigin = useRef.isNotBlank() && (attempt % 2 == 0)
            try {
                streamClient.newCall(buildUpstreamRequest(url, useRef, null, includeOrigin, cookie)).execute().use { resp ->
                    if (resp.isSuccessful) {
                        val bytes = resp.body?.bytes() ?: ByteArray(0)
                        if (bytes.isNotEmpty()) return bytes
                        lastErr = RuntimeException("Boş segment yanıtı")
                    } else {
                        lastErr = RuntimeException("HTTP ${resp.code}")
                    }
                }
            } catch (e: Exception) {
                lastErr = e
            }
            if (attempt + 1 < maxAttempts) {
                try {
                    val delayMs = when (attempt) {
                        0 -> 350L
                        1 -> 750L
                        2 -> 1400L
                        else -> 2200L
                    }
                    Thread.sleep(delayMs)
                } catch (_: InterruptedException) {
                    throw RuntimeException("İptal edildi")
                }
            }
        }
        throw lastErr ?: RuntimeException("Veri indirilemedi")
    }

    private fun fetchTextWithRetry(url: String, ref: String, cookie: String = ""): Pair<String, String> {
        var lastErr: Exception? = null
        val strategies = listOf(
            Triple(ref, true, cookie),
            Triple(ref, false, cookie),
            Triple("", false, cookie)
        )
        for ((useRef, includeOrigin, ck) in strategies) {
            try {
                httpClient.newCall(buildUpstreamRequest(url, useRef, null, includeOrigin, ck)).execute().use { resp ->
                    if (resp.isSuccessful) {
                        val finalUrl = resp.request.url.toString()
                        val text = resp.body?.string() ?: ""
                        return finalUrl to text
                    }
                    lastErr = RuntimeException("HTTP ${resp.code}")
                }
            } catch (e: Exception) {
                lastErr = e
            }
        }
        throw lastErr ?: RuntimeException("İçerik alınamadı")
    }

    private fun rewriteHlsPlaylist(body: String, baseUrl: String, ref: String, ck: String = ""): String {
        fun wrap(rawRef: String): String {
            return try {
                val abs = resolveUrlSafe(baseUrl, rawRef)
                if (!abs.startsWith("http://") && !abs.startsWith("https://")) return rawRef
                val sb = StringBuilder("/api/ozgur/hls-proxy?")
                if (ref.isNotBlank()) {
                    sb.append("ref=").append(URLEncoder.encode(ref, "UTF-8")).append("&")
                }
                if (ck.isNotBlank()) {
                    sb.append("ck=").append(URLEncoder.encode(ck, "UTF-8")).append("&")
                }
                sb.append("url=").append(URLEncoder.encode(abs, "UTF-8"))
                sb.toString()
            } catch (_: Exception) {
                rawRef
            }
        }

        val uriRegex = Regex("""URI="([^"]+)"""")
        return body.split(Regex("\\r?\\n")).joinToString("\n") { line ->
            val trimmed = line.trim()
            when {
                trimmed.isEmpty() -> line
                trimmed.startsWith("#") -> uriRegex.replace(line) { m -> "URI=\"${wrap(m.groupValues[1])}\"" }
                else -> wrap(trimmed)
            }
        }
    }

    private fun handleHlsProxy(req: HttpRequest, out: OutputStream) {
        val target = req.query["url"]?.trim() ?: ""
        val ref = req.query["ref"]?.trim() ?: ""
        val ck = req.query["ck"]?.trim() ?: ""
        if (!target.startsWith("http://") && !target.startsWith("https://")) {
            sendText(out, 400, "Geçersiz akış adresi")
            return
        }
        try {
            val upReq = buildUpstreamRequest(target, ref, req.headers["range"], true, ck)
            streamClient.newCall(upReq).execute().use { resp ->
                if (!resp.isSuccessful && resp.code != 206) {
                    sendText(out, resp.code, "Kaynak sunucu yanıt vermedi")
                    return
                }
                val ct = (resp.header("Content-Type") ?: "").lowercase()
                val looksPlaylist = ct.contains("mpegurl") || ct.startsWith("text/") ||
                    Regex("""\.(?:m3u8|txt)(?:$|\?)|/w/""", RegexOption.IGNORE_CASE).containsMatchIn(target)
                if (looksPlaylist) {
                    val rawText = resp.body?.string() ?: ""
                    if (rawText.trimStart().startsWith("#EXTM3U", ignoreCase = true)) {
                        val rewritten = rewriteHlsPlaylist(rawText, resp.request.url.toString(), ref, ck)
                        val bytes = rewritten.toByteArray(StandardCharsets.UTF_8)
                        sendResponse(
                            out, 200, "application/vnd.apple.mpegurl; charset=utf-8", bytes,
                            mapOf("Cache-Control" to "no-cache")
                        )
                        return
                    }
                    val bytes = rawText.toByteArray(StandardCharsets.UTF_8)
                    sendResponse(out, 200, resp.header("Content-Type") ?: "text/plain; charset=utf-8", bytes)
                    return
                }

                val extra = LinkedHashMap<String, String>()
                resp.header("Content-Range")?.let { extra["Content-Range"] = it }
                resp.header("Accept-Ranges")?.let { extra["Accept-Ranges"] = it }
                val contentLen = resp.header("Content-Length")?.toLongOrNull() ?: -1L
                val bodyStream = resp.body?.byteStream()
                streamResponse(out, resp.code, resp.header("Content-Type") ?: "video/mp2t", contentLen, extra, bodyStream)
            }
        } catch (e: Exception) {
            try {
                sendText(out, 502, e.message ?: "Akış vekili hatası")
            } catch (_: Exception) {
            }
        }
    }

    private fun srtToVtt(raw: String): String {
        if (raw.trimStart().startsWith("WEBVTT", ignoreCase = true)) return raw
        val cleaned = raw.replace("\r\n", "\n").replace("\r", "\n")
        val body = cleaned.replace(Regex("""(\d{2}:\d{2}:\d{2}),(\d{3})"""), "$1.$2")
        return "WEBVTT\n\n$body"
    }

    private fun handleGenericProxy(req: HttpRequest, out: OutputStream) {
        val target = req.query["url"]?.trim() ?: ""
        val ref = req.query["ref"]?.trim() ?: ""
        if (!target.startsWith("http://") && !target.startsWith("https://")) {
            sendText(out, 400, "Geçersiz URL")
            return
        }
        try {
            val upReq = buildUpstreamRequest(target, ref)
            httpClient.newCall(upReq).execute().use { resp ->
                if (!resp.isSuccessful) {
                    sendText(out, resp.code, "Kaynak yanıt vermedi")
                    return
                }
                if (req.query["sub"] == "1") {
                    val vtt = srtToVtt(resp.body?.string() ?: "")
                    sendResponse(out, 200, "text/vtt; charset=utf-8", vtt.toByteArray(StandardCharsets.UTF_8))
                    return
                }
                val bytes = resp.body?.bytes() ?: ByteArray(0)
                sendResponse(out, 200, resp.header("Content-Type") ?: "application/octet-stream", bytes)
            }
        } catch (e: Exception) {
            sendText(out, 502, e.message ?: "Vekil hatası")
        }
    }

    // ── Downloads Engine ──

    private fun unwrapTarget(rawUrl: String, rawRef: String?): Triple<String, String, String> {
        var url = rawUrl.trim()
        var ref = rawRef?.trim() ?: ""
        var ck = ""
        val markers = listOf("/api/ozgur/hls-proxy?", "/api/ozgur/proxy?")
        for (marker in markers) {
            val proxyIdx = url.indexOf(marker)
            if (proxyIdx >= 0) {
                val q = url.substring(proxyIdx + marker.length)
                for (pair in q.split('&')) {
                    val eq = pair.indexOf('=')
                    if (eq <= 0) continue
                    val k = try { URLDecoder.decode(pair.substring(0, eq), "UTF-8") } catch (_: Exception) { pair.substring(0, eq) }
                    val v = try { URLDecoder.decode(pair.substring(eq + 1), "UTF-8") } catch (_: Exception) { pair.substring(eq + 1) }
                    if (k == "url" && v.isNotBlank()) url = v
                    if (k == "ref" && ref.isBlank()) ref = v
                    if (k == "ck" && v.isNotBlank()) ck = v
                }
                break
            }
        }
        return Triple(url, ref, ck)
    }

    private fun looksLikeDirectVideoUrl(url: String): Boolean {
        return Regex("""\.(?:mp4|m4v|mkv|webm|mov|avi)(?:$|[?#])""", RegexOption.IGNORE_CASE).containsMatchIn(url)
    }

    private fun looksLikeHlsUrl(url: String): Boolean {
        return Regex("""\.m3u8(?:$|[?#])|/master\.txt(?:$|[?#])|/(?:mn|m3|hls|w)/""", RegexOption.IGNORE_CASE).containsMatchIn(url)
    }

    private fun sanitizeFilename(title: String, ext: String): String {
        val clean = title.replace(Regex("""[<>:"/\\|?*\x00-\x1f]"""), " ").replace(Regex("\\s+"), " ").trim().take(90)
        return "${clean.ifEmpty { "ozgurceizle-video" }}.$ext"
    }

    private data class HlsSegment(
        val url: String,
        val keyUrl: String?,
        val ivHex: String?,
        val sequence: Int
    )

    private data class ParsedHls(
        val variants: List<Triple<String, String, Int?>>,
        val segments: List<HlsSegment>,
        val initMapUrl: String?
    )

    private fun parseM3u8Content(baseUrl: String, rawText: String): ParsedHls {
        val lines = rawText.split(Regex("\\r?\\n")).map { it.trim() }.filter { it.isNotEmpty() }
        val variants = ArrayList<Triple<String, String, Int?>>()
        val segments = ArrayList<HlsSegment>()
        var initMapUrl: String? = null
        var currentKeyUrl: String? = null
        var currentIvHex: String? = null
        var mediaSeq = 0
        var segIdx = 0

        var i = 0
        while (i < lines.size) {
            val line = lines[i]
            when {
                line.startsWith("#EXT-X-MEDIA-SEQUENCE:") -> {
                    mediaSeq = line.substringAfter(':').trim().toIntOrNull() ?: 0
                }
                line.startsWith("#EXT-X-MAP:") -> {
                    val uriM = Regex("""URI="([^"]+)"""").find(line)
                    if (uriM != null) {
                        initMapUrl = resolveUrlSafe(baseUrl, uriM.groupValues[1])
                    }
                }
                line.startsWith("#EXT-X-KEY:") -> {
                    val method = Regex("""METHOD=([^,\s]+)""").find(line)?.groupValues?.get(1)?.uppercase() ?: "NONE"
                    if (method == "NONE") {
                        currentKeyUrl = null
                        currentIvHex = null
                    } else if (method == "AES-128") {
                        val uriM = Regex("""URI="([^"]+)"""").find(line)
                        currentKeyUrl = uriM?.groupValues?.get(1)?.let { resolveUrlSafe(baseUrl, it) }
                        currentIvHex = Regex("""IV=0[xX]([0-9a-fA-F]+)""").find(line)?.groupValues?.get(1)
                    }
                }
                line.startsWith("#EXT-X-STREAM-INF:") -> {
                    if (i + 1 < lines.size && !lines[i + 1].startsWith("#")) {
                        val nextUrl = resolveUrlSafe(baseUrl, lines[i + 1])
                        val bw = Regex("""BANDWIDTH=(\d+)""").find(line)?.groupValues?.get(1)?.toLongOrNull() ?: 0L
                        val h = Regex("""RESOLUTION=\d+x(\d+)""", RegexOption.IGNORE_CASE).find(line)?.groupValues?.get(1)?.toIntOrNull()
                        val label = when {
                            h != null -> "${h}p HLS"
                            bw > 0 -> "${(bw / 1000)} kbps HLS"
                            else -> "HLS Akışı"
                        }
                        variants.add(Triple(nextUrl, label, h))
                        i += 2
                        continue
                    }
                }
                !line.startsWith("#") -> {
                    val segUrl = resolveUrlSafe(baseUrl, line)
                    segments.add(HlsSegment(segUrl, currentKeyUrl, currentIvHex, mediaSeq + segIdx))
                    segIdx++
                }
            }
            i++
        }
        variants.sortByDescending { it.third ?: 0 }
        return ParsedHls(variants, segments, initMapUrl)
    }

    private fun decryptAes128(data: ByteArray, key: ByteArray, ivHex: String?, seq: Int): ByteArray {
        val iv = ByteArray(16)
        if (!ivHex.isNullOrBlank()) {
            val padded = ivHex.padStart(32, '0').takeLast(32)
            for (i in 0 until 16) {
                iv[i] = padded.substring(i * 2, i * 2 + 2).toInt(16).toByte()
            }
        } else {
            val bb = ByteBuffer.allocate(16)
            bb.putLong(0L)
            bb.putLong(seq.toLong())
            System.arraycopy(bb.array(), 0, iv, 0, 16)
        }
        val cipher = Cipher.getInstance("AES/CBC/PKCS5Padding")
        cipher.init(Cipher.DECRYPT_MODE, SecretKeySpec(key, "AES"), IvParameterSpec(iv))
        return cipher.doFinal(data)
    }

    private fun handleFastDownload(req: HttpRequest, out: OutputStream) {
        val (targetUrl, ref, ck) = unwrapTarget(req.query["url"] ?: "", req.query["referer"])
        val title = req.query["title"]?.trim().orEmpty().ifEmpty { "ozgurceizle-video" }
        if (!targetUrl.startsWith("http://") && !targetUrl.startsWith("https://")) {
            sendText(out, 400, "Geçersiz indirme bağlantısı")
            return
        }
        try {
            val upReq = buildUpstreamRequest(targetUrl, ref, null, true, ck)
            streamClient.newCall(upReq).execute().use { resp ->
                if (!resp.isSuccessful) {
                    sendText(out, resp.code, "Kaynak dosya açılamadı")
                    return
                }
                val ext = Regex("""\.([a-z0-9]{2,5})(?:[?#]|$)""", RegexOption.IGNORE_CASE)
                    .find(targetUrl)?.groupValues?.get(1)?.lowercase() ?: "mp4"
                val filename = sanitizeFilename(title, ext)
                val extra = mapOf("Content-Disposition" to "attachment; filename*=UTF-8''${URLEncoder.encode(filename, "UTF-8")}")
                val len = resp.header("Content-Length")?.toLongOrNull() ?: -1L
                streamResponse(out, 200, resp.header("Content-Type") ?: "video/mp4", len, extra, resp.body?.byteStream())
            }
        } catch (e: Exception) {
            sendText(out, 502, e.message ?: "İndirme hatası")
        }
    }

    private fun handleDownloadOptions(req: HttpRequest, out: OutputStream) {
        try {
            val body = JSONObject(String(req.body, StandardCharsets.UTF_8))
            val (url, ref, ck) = unwrapTarget(body.optString("url", ""), body.optString("referer", ""))
            if (!url.startsWith("http://") && !url.startsWith("https://")) {
                sendText(out, 400, "Geçersiz adres")
                return
            }

            if (looksLikeDirectVideoUrl(url)) {
                var sizeBytes: Long? = null
                var acceptRanges = false
                try {
                    httpClient.newCall(buildUpstreamRequest(url, ref, "bytes=0-0", true, ck)).execute().use { resp ->
                        if (resp.code == 206) {
                            acceptRanges = true
                            val cr = resp.header("Content-Range") ?: ""
                            sizeBytes = Regex("""/(\d+)$""").find(cr)?.groupValues?.get(1)?.toLongOrNull()
                        } else if (resp.isSuccessful) {
                            sizeBytes = resp.header("Content-Length")?.toLongOrNull()
                        }
                    }
                } catch (_: Exception) {
                }
                val variant = JSONObject()
                    .put("url", wrapProxyTarget(url, ref, ck))
                    .put("label", if (acceptRanges) "Doğrudan Video (MP4 · Hızlı İndirme)" else "Doğrudan Video (MP4)")
                    .put("height", 1080)
                    .put("bandwidth", 0)
                val res = JSONObject()
                    .put("kind", "file")
                    .put("sizeBytes", sizeBytes ?: JSONObject.NULL)
                    .put("acceptRanges", acceptRanges)
                    .put("variants", JSONArray().put(variant))
                    .put("audio", JSONArray())
                    .put("subtitles", JSONArray())
                sendJson(out, 200, res.toString())
                return
            }

            // Probe as HLS (handles .m3u8, master.txt, AND extensionless HLS playlists)
            val variants = JSONArray()
            var isHls = looksLikeHlsUrl(url)
            try {
                val (finalUrl, text) = fetchTextWithRetry(url, ref, ck)
                if (text.trimStart().startsWith("#EXTM3U", ignoreCase = true)) {
                    isHls = true
                    val parsed = parseM3u8Content(finalUrl, text)
                    for ((vUrl, vLabel, vHeight) in parsed.variants) {
                        val wrappedUrl = wrapProxyTarget(vUrl, ref, ck)
                        variants.put(
                            JSONObject()
                                .put("url", wrappedUrl)
                                .put("label", vLabel)
                                .put("height", vHeight ?: JSONObject.NULL)
                                .put("bandwidth", 0)
                        )
                    }
                }
            } catch (_: Exception) {
            }

            if (isHls) {
                if (variants.length() == 0) {
                    variants.put(
                        JSONObject()
                            .put("url", wrapProxyTarget(url, ref, ck))
                            .put("label", "Varsayılan HLS (Paralel Parça)")
                            .put("height", 1080)
                            .put("bandwidth", 0)
                    )
                }
                val res = JSONObject()
                    .put("kind", "hls")
                    .put("sizeBytes", JSONObject.NULL)
                    .put("acceptRanges", true)
                    .put("variants", variants)
                    .put("audio", JSONArray())
                    .put("subtitles", JSONArray())
                sendJson(out, 200, res.toString())
                return
            }

            val fallbackVariant = JSONObject()
                .put("url", wrapProxyTarget(url, ref, ck))
                .put("label", "Doğrudan Video")
                .put("height", 1080)
                .put("bandwidth", 0)
            sendJson(
                out, 200,
                JSONObject()
                    .put("kind", "file")
                    .put("sizeBytes", JSONObject.NULL)
                    .put("acceptRanges", false)
                    .put("variants", JSONArray().put(fallbackVariant))
                    .put("audio", JSONArray())
                    .put("subtitles", JSONArray())
                    .toString()
            )
        } catch (e: Exception) {
            sendText(out, 500, e.message ?: "Seçenekler alınamadı")
        }
    }

    private fun serializeJob(e: DownloadEntry): JSONObject {
        val cpArr = JSONArray()
        for (v in e.chunkProgress) cpArr.put(v)
        return JSONObject()
            .put("id", e.id)
            .put("title", e.title)
            .put("kind", "offline")
            .put("status", e.status)
            .put("filePath", e.file.absolutePath)
            .put("subtitlePath", JSONObject.NULL)
            .put("bytesDownloaded", e.bytesDownloaded)
            .put("totalBytes", e.totalBytes ?: JSONObject.NULL)
            .put("totalSegments", e.totalSegments)
            .put("completedSegments", e.completedSegments)
            .put("connections", e.connections)
            .put("chunkProgress", cpArr)
            .put("progress", e.progress)
            .put("deleteAfterWatch", e.deleteAfterWatch)
            .put("error", e.error ?: JSONObject.NULL)
            .put("createdAt", e.createdAt)
            .put("quality", e.quality ?: JSONObject.NULL)
            .put("note", e.note ?: JSONObject.NULL)
            .put("savedPath", e.savedPath ?: JSONObject.NULL)
            .put("speedBps", e.speedBps)
            .put("etaSec", e.etaSec ?: JSONObject.NULL)
    }

    private fun updateDownloadSpeed(e: DownloadEntry) {
        val now = System.currentTimeMillis()
        val dt = (now - e.lastSampleAt) / 1000.0
        if (dt >= 0.4) {
            val delta = e.bytesDownloaded - e.lastSampleBytes
            val speed = (delta / dt).coerceAtLeast(0.0)
            e.speedBps = speed
            e.lastSampleAt = now
            e.lastSampleBytes = e.bytesDownloaded
            val total = e.totalBytes ?: 0L
            if (total > 0 && speed > 0) {
                e.etaSec = ((total - e.bytesDownloaded) / speed).toLong().coerceAtLeast(0L)
            } else if (e.totalSegments > 0 && e.completedSegments > 0 && speed > 0) {
                val rem = e.totalSegments - e.completedSegments
                val avg = e.bytesDownloaded.toDouble() / e.completedSegments
                e.etaSec = ((rem * avg) / speed).toLong().coerceAtLeast(0L)
            }
        }
    }

    private fun resolveHlsPlan(url: String, ref: String, ck: String = ""): Pair<List<HlsSegment>, String?> {
        val (firstFinal, firstText) = fetchTextWithRetry(url, ref, ck)
        if (!firstText.trimStart().startsWith("#EXTM3U", ignoreCase = true)) {
            throw RuntimeException("Geçerli HLS oynatma listesi alınamadı")
        }
        val first = parseM3u8Content(firstFinal, firstText)
        if (first.variants.isNotEmpty()) {
            var lastErr: Exception? = null
            for ((vUrl, _, _) in first.variants) {
                try {
                    val (secFinal, secText) = fetchTextWithRetry(vUrl, ref, ck)
                    if (secText.trimStart().startsWith("#EXTM3U", ignoreCase = true)) {
                        val second = parseM3u8Content(secFinal, secText)
                        if (second.segments.isNotEmpty()) return second.segments to second.initMapUrl
                    }
                } catch (e: Exception) {
                    lastErr = e
                }
            }
            if (first.segments.isEmpty()) throw lastErr ?: RuntimeException("HLS kalite akışı açılamadı")
        }
        return first.segments to first.initMapUrl
    }

    private fun detectIfPlaylist(url: String, ref: String, ck: String = ""): Boolean {
        if (looksLikeDirectVideoUrl(url)) return false
        if (looksLikeHlsUrl(url)) return true
        val attempts = listOf(
            Pair("bytes=0-256", true),
            Pair("bytes=0-256", false),
            Pair(null, true),
            Pair(null, false)
        )
        for ((rangeHdr, includeOrigin) in attempts) {
            try {
                httpClient.newCall(buildUpstreamRequest(url, ref, rangeHdr, includeOrigin, ck)).execute().use { resp ->
                    if (!resp.isSuccessful && resp.code != 206) return@use
                    val ct = (resp.header("Content-Type") ?: "").lowercase()
                    if (ct.contains("mpegurl")) return true
                    if (ct.startsWith("video/") && !ct.contains("mp2t")) return false
                    val stream = resp.body?.byteStream() ?: return@use
                    val buf = ByteArray(256)
                    val n = stream.read(buf)
                    if (n > 0) {
                        val head = String(buf, 0, n, StandardCharsets.UTF_8)
                        return head.trimStart().startsWith("#EXTM3U", ignoreCase = true)
                    }
                }
            } catch (_: Exception) {
            }
        }
        return false
    }

    private fun handleDownloadStart(req: HttpRequest, out: OutputStream) {
        try {
            val body = JSONObject(String(req.body, StandardCharsets.UTF_8))
            val choice = body.optJSONObject("choice")
            val bodyUrl = body.optString("url", "")
            val bodyRef = body.optString("referer", "")
            val rawUrl = choice?.optString("variantUrl", "")?.takeIf { it.isNotBlank() } ?: bodyUrl
            val rawRef = choice?.optString("referer", "")?.takeIf { it.isNotBlank() } ?: bodyRef
            val (targetUrl, unwrappedRef, unwrappedCk) = unwrapTarget(rawUrl, rawRef)
            val (_, fallbackRef, fallbackCk) = unwrapTarget(bodyUrl, bodyRef)
            val ref = unwrappedRef.ifBlank { fallbackRef }
            val ck = unwrappedCk.ifBlank { fallbackCk }
            if (!targetUrl.startsWith("http://") && !targetUrl.startsWith("https://")) {
                sendText(out, 400, "Geçersiz akış adresi")
                return
            }

            val id = body.optString("id", "").ifBlank { "dl-${System.currentTimeMillis()}" }
            val title = body.optString("title", "Video").ifBlank { "Video" }
            val saveToDevice = choice?.optBoolean("saveToDevice", body.optBoolean("saveToDevice", true))
                ?: body.optBoolean("saveToDevice", true)
            val initialHlsGuess = looksLikeHlsUrl(targetUrl)
            val extGuess = if (initialHlsGuess) "ts" else Regex("""\.([a-z0-9]{2,5})(?:[?#]|$)""", RegexOption.IGNORE_CASE)
                .find(targetUrl)?.groupValues?.get(1)?.lowercase() ?: "mp4"
            val initialFile = File(downloadDir, "$id.$extGuess")
            val conns = (choice?.optInt("connections", 0)?.takeIf { it > 0 } ?: body.optInt("connections", 6)).coerceIn(2, 6)
            val quality = choice?.optString("quality", "")?.takeIf { it.isNotBlank() }

            val entry = DownloadEntry(
                id = id,
                title = title,
                file = initialFile,
                deleteAfterWatch = body.optBoolean("deleteAfterWatch", false),
                saveToDevice = saveToDevice,
                quality = quality,
                connections = conns,
                chunkProgress = DoubleArray(conns) { 0.0 },
                note = "Bağlanıyor (${conns}x bağlantı)…"
            )
            downloadJobs[id] = entry

            downloadPool.execute {
                try {
                    downloadDir.mkdirs()
                    val isHls = detectIfPlaylist(targetUrl, ref, ck)
                    if (isHls) {
                        val tsFile = File(downloadDir, "$id.ts")
                        entry.file = tsFile
                        entry.note = "HLS akışı çözümleniyor…"
                        val (segments, initMapUrl) = resolveHlsPlan(targetUrl, ref, ck)
                        if (segments.isEmpty()) throw RuntimeException("HLS parçası bulunamadı")
                        entry.totalSegments = segments.size
                        entry.note = "Paralel HLS Motoru • ${conns}x bağlantı"

                        val keyCache = HashMap<String, ByteArray>()
                        FileOutputStream(tsFile).use { fos ->
                            if (!initMapUrl.isNullOrBlank()) {
                                val initBytes = fetchBytesWithRetry(initMapUrl, ref, 3, ck)
                                fos.write(initBytes)
                                entry.bytesDownloaded += initBytes.size
                            }

                            var offset = 0
                            while (offset < segments.size && !entry.cancelled.get()) {
                                val batchEnd = minOf(segments.size, offset + conns)
                                val batch = segments.subList(offset, batchEnd)

                                // Pre-fetch any AES-128 keys needed for this batch
                                for (seg in batch) {
                                    val kUrl = seg.keyUrl ?: continue
                                    if (!keyCache.containsKey(kUrl)) {
                                        keyCache[kUrl] = fetchBytesWithRetry(kUrl, ref, 3, ck)
                                    }
                                }

                                val tasks = batch.map { seg ->
                                    Callable<ByteArray> {
                                        if (entry.cancelled.get()) throw RuntimeException("İptal edildi")
                                        val raw = fetchBytesWithRetry(seg.url, ref, 5, ck)
                                        val kUrl = seg.keyUrl
                                        if (kUrl != null) {
                                            val keyBytes = keyCache[kUrl]
                                            if (keyBytes != null && keyBytes.size == 16) {
                                                decryptAes128(raw, keyBytes, seg.ivHex, seg.sequence)
                                            } else raw
                                        } else raw
                                    }
                                }

                                val futures = tasks.map { segmentPool.submit(it) }
                                for ((bIdx, fut) in futures.withIndex()) {
                                    if (entry.cancelled.get()) break
                                    val chunk = fut.get()
                                    fos.write(chunk)
                                    val absIdx = offset + bIdx
                                    entry.bytesDownloaded += chunk.size
                                    entry.completedSegments = absIdx + 1
                                    entry.progress = (absIdx + 1).toDouble() / segments.size
                                    val slot = absIdx % conns
                                    val slotsTotal = ((segments.size + conns - 1) / conns).coerceAtLeast(1)
                                    val slotDone = (absIdx / conns) + 1
                                    entry.chunkProgress[slot] = (slotDone.toDouble() / slotsTotal).coerceAtMost(1.0)
                                    updateDownloadSpeed(entry)
                                }
                                offset = batchEnd
                            }
                        }
                    } else {
                        val mp4File = File(downloadDir, "$id.${extGuess.ifEmpty { "mp4" }}")
                        entry.file = mp4File
                        entry.connections = 1
                        entry.totalSegments = 1
                        entry.chunkProgress = DoubleArray(1) { 0.0 }
                        entry.note = "Doğrudan yüksek hızlı akış"

                        val mp4Strategies = listOf(
                            Pair(ref, true),
                            Pair(ref, false),
                            Pair("", false)
                        )
                        var downloaded = false
                        var lastMp4Err: Exception? = null
                        for ((useRef, includeOrigin) in mp4Strategies) {
                            if (entry.cancelled.get()) break
                            try {
                                streamClient.newCall(buildUpstreamRequest(targetUrl, useRef, null, includeOrigin, ck)).execute().use { resp ->
                                    if (!resp.isSuccessful) {
                                        lastMp4Err = RuntimeException("HTTP ${resp.code}")
                                        return@use
                                    }
                                    val ct = (resp.header("Content-Type") ?: "").lowercase()
                                    if (ct.contains("text/html")) {
                                        lastMp4Err = RuntimeException("Sunucu video yerine web sayfası döndürdü (farklı kaynak seçin)")
                                        return@use
                                    }
                                    val total = resp.header("Content-Length")?.toLongOrNull()
                                    entry.totalBytes = total
                                    val input = resp.body?.byteStream() ?: throw RuntimeException("Boş yanıt")
                                    FileOutputStream(mp4File).use { fos ->
                                        val buf = ByteArray(65536)
                                        while (!entry.cancelled.get()) {
                                            val n = input.read(buf)
                                            if (n <= 0) break
                                            fos.write(buf, 0, n)
                                            entry.bytesDownloaded += n
                                            val pct = if (total != null && total > 0) {
                                                (entry.bytesDownloaded.toDouble() / total).coerceAtMost(0.995)
                                            } else 0.5
                                            entry.progress = pct
                                            entry.chunkProgress[0] = pct
                                            updateDownloadSpeed(entry)
                                        }
                                    }
                                    downloaded = true
                                }
                                if (downloaded) break
                            } catch (ex: Exception) {
                                lastMp4Err = ex
                            }
                        }
                        if (!downloaded && !entry.cancelled.get()) {
                            throw lastMp4Err ?: RuntimeException("Doğrudan video indirilemedi")
                        }
                    }

                    if (entry.cancelled.get()) {
                        entry.status = "cancelled"
                        entry.file.delete()
                    } else {
                        entry.totalBytes = entry.file.length()
                        entry.progress = 1.0
                        entry.chunkProgress = DoubleArray(entry.connections) { 1.0 }
                        entry.speedBps = 0.0
                        entry.etaSec = 0L

                        if (entry.saveToDevice && onAutoSaveDownload != null) {
                            val ext = entry.file.extension.ifEmpty { "mp4" }
                            val mime = if (ext.equals("ts", true)) "video/mp2t" else "video/mp4"
                            val finalFilename = sanitizeFilename(entry.title, ext)
                            val saved = onAutoSaveDownload.invoke(entry.file, finalFilename, mime)
                            if (!saved.isNullOrBlank()) {
                                entry.savedPath = saved
                                entry.note = "Kaydedildi: $saved"
                            }
                        }
                        entry.status = "completed"
                        saveDownloadsIndex()
                    }
                } catch (e: Exception) {
                    if (entry.cancelled.get()) {
                        entry.status = "cancelled"
                    } else {
                        val rootCause = (e as? java.util.concurrent.ExecutionException)?.cause ?: e
                        entry.status = "failed"
                        entry.error = rootCause.message?.takeIf { it.isNotBlank() } ?: "İndirme başarısız"
                    }
                }
            }
            sendJson(out, 200, serializeJob(entry).toString())
        } catch (e: Exception) {
            sendText(out, 500, e.message ?: "İndirme başlatılamadı")
        }
    }

    private fun handleDownloadList(out: OutputStream) {
        val arr = JSONArray()
        downloadJobs.values.sortedByDescending { it.createdAt }.forEach { arr.put(serializeJob(it)) }
        sendJson(out, 200, arr.toString())
    }

    private fun handleDownloadCancel(req: HttpRequest, out: OutputStream) {
        val id = JSONObject(String(req.body, StandardCharsets.UTF_8)).optString("id", "")
        val entry = downloadJobs[id]
        if (entry != null) {
            entry.cancelled.set(true)
            entry.status = "cancelled"
            sendJson(out, 200, "true")
        } else {
            sendJson(out, 200, "false")
        }
    }

    private fun handleDownloadDelete(req: HttpRequest, out: OutputStream) {
        val id = JSONObject(String(req.body, StandardCharsets.UTF_8)).optString("id", "")
        val entry = downloadJobs.remove(id)
        if (entry != null) {
            entry.cancelled.set(true)
            entry.file.delete()
            saveDownloadsIndex()
            sendJson(out, 200, "true")
        } else {
            sendJson(out, 200, "false")
        }
    }

    private fun handleDownloadPlay(req: HttpRequest, out: OutputStream) {
        val id = JSONObject(String(req.body, StandardCharsets.UTF_8)).optString("id", "")
        val entry = downloadJobs[id]
        if (entry == null || entry.status != "completed" || !entry.file.exists()) {
            sendText(out, 404, "İndirilen dosya hazır değil")
            return
        }
        val res = JSONObject()
            .put("videoUrl", "/api/ozgur/downloads/file/${URLEncoder.encode(id, "UTF-8")}")
            .put("subtitles", JSONArray())
        sendJson(out, 200, res.toString())
    }

    private fun handleServeDownloadFile(req: HttpRequest, out: OutputStream, id: String) {
        val entry = downloadJobs[id]
        if (entry == null || !entry.file.exists()) {
            sendText(out, 404, "Dosya bulunamadı")
            return
        }
        val file = entry.file
        val size = file.length()
        val ext = file.extension.lowercase()
        val ct = when (ext) {
            "ts" -> "video/mp2t"
            "m4v" -> "video/x-m4v"
            else -> "video/mp4"
        }
        val extra = LinkedHashMap<String, String>()
        extra["Accept-Ranges"] = "bytes"
        if (req.query["attachment"] == "1") {
            val fname = sanitizeFilename(entry.title, ext.ifEmpty { "mp4" })
            extra["Content-Disposition"] = "attachment; filename*=UTF-8''${URLEncoder.encode(fname, "UTF-8")}"
        }

        val range = req.headers["range"]
        if (!range.isNullOrBlank() && size > 0) {
            val m = Regex("""^bytes=(\d*)-(\d*)$""", RegexOption.IGNORE_CASE).find(range.trim())
            if (m != null) {
                val start = m.groupValues[1].toLongOrNull() ?: 0L
                val end = (m.groupValues[2].toLongOrNull() ?: (size - 1)).coerceAtMost(size - 1)
                if (start <= end && start < size) {
                    val len = end - start + 1
                    extra["Content-Range"] = "bytes $start-$end/$size"
                    writeHeaders(out, 206, ct, len, extra)
                    RandomAccessFile(file, "r").use { raf ->
                        raf.seek(start)
                        val buf = ByteArray(65536)
                        var remaining = len
                        while (remaining > 0) {
                            val n = raf.read(buf, 0, minOf(buf.size.toLong(), remaining).toInt())
                            if (n <= 0) break
                            out.write(buf, 0, n)
                            remaining -= n
                        }
                    }
                    out.flush()
                    return
                }
            }
        }
        file.inputStream().use { fis ->
            streamResponse(out, 200, ct, size, extra, fis)
        }
    }

    // ── Phone Remote Control (LAN SSE) ──

    private fun handleRemoteStart(out: OutputStream) {
        val pin = (1000 + random.nextInt(9000)).toString()
        remoteSessions[pin] = RemoteSession(pin)
        val lanIp = getLanIpAddress()
        val url = "http://$lanIp:$port/remote?pin=$pin"
        val res = JSONObject()
            .put("running", true)
            .put("url", url)
            .put("address", lanIp)
            .put("pin", pin)
            .put("port", port)
        sendJson(out, 200, res.toString())
    }

    private fun handleRemoteStop(req: HttpRequest, out: OutputStream) {
        val pin = JSONObject(String(req.body, StandardCharsets.UTF_8)).optString("pin", "")
        val session = remoteSessions.remove(pin)
        session?.clients?.forEach {
            try {
                it.close()
            } catch (_: Exception) {
            }
        }
        sendJson(out, 200, JSONObject().put("ok", true).toString())
    }

    private fun handleRemoteEvents(req: HttpRequest, out: OutputStream) {
        val pin = req.query["pin"] ?: ""
        val session = remoteSessions[pin]
        if (session == null) {
            sendText(out, 404, "Oturum yok")
            return
        }
        writeSseHeaders(out)
        session.clients.add(out)
        try {
            val initMsg = "data: ${JSONObject().put("action", "connected").put("query", pin)}\n\n"
            out.write(initMsg.toByteArray(StandardCharsets.UTF_8))
            out.flush()
            while (running.get() && remoteSessions.containsKey(pin)) {
                Thread.sleep(20000)
                out.write(": ping\n\n".toByteArray(StandardCharsets.UTF_8))
                out.flush()
            }
        } catch (_: Exception) {
        } finally {
            session.clients.remove(out)
            try {
                out.close()
            } catch (_: Exception) {
            }
        }
    }

    private fun handleRemoteSend(req: HttpRequest, out: OutputStream) {
        val body = JSONObject(String(req.body, StandardCharsets.UTF_8))
        val pin = body.optString("pin", "")
        val session = remoteSessions[pin]
        if (session == null) {
            sendText(out, 404, "Kumanda oturumu bulunamadı veya kapandı.")
            return
        }
        val payload = JSONObject()
            .put("action", body.optString("action", "key"))
            .put("query", body.optString("query", ""))
        if (body.has("x")) payload.put("x", body.optDouble("x"))
        if (body.has("y")) payload.put("y", body.optDouble("y"))
        val wire = "data: $payload\n\n".toByteArray(StandardCharsets.UTF_8)
        for (client in session.clients) {
            try {
                synchronized(client) {
                    client.write(wire)
                    client.flush()
                }
            } catch (_: Exception) {
                session.clients.remove(client)
            }
        }
        sendJson(out, 200, JSONObject().put("ok", true).put("delivered", session.clients.size).toString())
    }

    // ── Watch Together Rooms ──

    private fun serializeRoom(room: WatchRoom): JSONObject {
        val msgs = JSONArray()
        room.messages.takeLast(40).forEach { m ->
            msgs.put(JSONObject().put("id", m.id).put("sender", m.sender).put("text", m.text).put("at", m.at))
        }
        return JSONObject()
            .put("code", room.code)
            .put("title", room.title)
            .put("mediaUrl", room.mediaUrl)
            .put("streamUrl", room.streamUrl)
            .put("poster", room.poster)
            .put("playing", room.playing)
            .put("position", room.position)
            .put("updatedAt", room.updatedAt)
            .put("host", room.host)
            .put("participantCount", maxOf(1, room.clients.size))
            .put("messages", msgs)
    }

    private fun broadcastRoom(room: WatchRoom, event: String, data: String) {
        val wire = "event: $event\ndata: $data\n\n".toByteArray(StandardCharsets.UTF_8)
        for (client in room.clients) {
            try {
                synchronized(client) {
                    client.write(wire)
                    client.flush()
                }
            } catch (_: Exception) {
                room.clients.remove(client)
            }
        }
    }

    private fun handleRoomCreate(req: HttpRequest, out: OutputStream) {
        val body = JSONObject(String(req.body, StandardCharsets.UTF_8))
        val code = UUID.randomUUID().toString().replace("-", "").take(6).uppercase()
        val host = body.optString("host", "Ev Sahibi").ifBlank { "Ev Sahibi" }
        val room = WatchRoom(
            code = code,
            title = body.optString("title", "Birlikte İzle Odası"),
            mediaUrl = body.optString("mediaUrl", ""),
            streamUrl = body.optString("streamUrl", ""),
            poster = body.optString("poster", ""),
            host = host
        )
        room.messages.add(RoomMessage(UUID.randomUUID().toString(), "Sistem", "$host odayı oluşturdu.", System.currentTimeMillis()))
        watchRooms[code] = room
        sendJson(out, 200, serializeRoom(room).toString())
    }

    private fun handleRoomGet(code: String, out: OutputStream) {
        val room = watchRooms[code] ?: return sendText(out, 404, "Oda bulunamadı.")
        sendJson(out, 200, serializeRoom(room).toString())
    }

    private fun handleRoomEvents(code: String, out: OutputStream) {
        val room = watchRooms[code] ?: return sendText(out, 404, "Oda yok")
        writeSseHeaders(out)
        room.clients.add(out)
        try {
            val init = "event: state\ndata: ${serializeRoom(room)}\n\n".toByteArray(StandardCharsets.UTF_8)
            synchronized(out) {
                out.write(init)
                out.flush()
            }
            broadcastRoom(room, "presence", JSONObject().put("participantCount", maxOf(1, room.clients.size)).toString())
            while (running.get() && watchRooms.containsKey(code)) {
                Thread.sleep(20000)
                synchronized(out) {
                    out.write(": ping\n\n".toByteArray(StandardCharsets.UTF_8))
                    out.flush()
                }
            }
        } catch (_: Exception) {
        } finally {
            room.clients.remove(out)
            broadcastRoom(room, "presence", JSONObject().put("participantCount", maxOf(1, room.clients.size)).toString())
            try {
                out.close()
            } catch (_: Exception) {
            }
        }
    }

    private fun handleRoomSync(code: String, req: HttpRequest, out: OutputStream) {
        val room = watchRooms[code] ?: return sendText(out, 404, "Oda bulunamadı.")
        val body = JSONObject(String(req.body, StandardCharsets.UTF_8))
        if (body.has("playing")) room.playing = body.optBoolean("playing", room.playing)
        if (body.has("position")) room.position = body.optDouble("position", room.position)
        val t = body.optString("title", "")
        if (t.isNotBlank()) room.title = t
        val s = body.optString("streamUrl", "")
        if (s.isNotBlank()) room.streamUrl = s
        room.updatedAt = System.currentTimeMillis()
        val syncData = JSONObject()
            .put("playing", room.playing)
            .put("position", room.position)
            .put("title", room.title)
            .put("streamUrl", room.streamUrl)
            .put("sender", body.optString("sender", ""))
            .put("updatedAt", room.updatedAt)
        broadcastRoom(room, "sync", syncData.toString())
        sendJson(out, 200, serializeRoom(room).toString())
    }

    private fun handleRoomChat(code: String, req: HttpRequest, out: OutputStream) {
        val room = watchRooms[code] ?: return sendText(out, 404, "Oda bulunamadı.")
        val body = JSONObject(String(req.body, StandardCharsets.UTF_8))
        val text = body.optString("text", "").trim().take(500)
        if (text.isEmpty()) return sendText(out, 400, "Boş mesaj")
        val sender = body.optString("sender", "Misafir").trim().take(40).ifEmpty { "Misafir" }
        val msg = RoomMessage(UUID.randomUUID().toString(), sender, text, System.currentTimeMillis())
        room.messages.add(msg)
        val json = JSONObject().put("id", msg.id).put("sender", msg.sender).put("text", msg.text).put("at", msg.at)
        broadcastRoom(room, "chat", json.toString())
        sendJson(out, 200, json.toString())
    }

    // ── Transfer ──

    private fun handleTransferStart(out: OutputStream) {
        val slot = 10 + random.nextInt(90)
        val pin = 1000 + random.nextInt(9000)
        val code = "OZG-$slot-$pin"
        transferCode = code
        transferPayload = null
        val address = "${getLanIpAddress()}:$port"
        sendJson(out, 200, JSONObject().put("code", code).put("address", address).toString())
    }

    private fun handleTransferPoll(out: OutputStream) {
        val data = transferPayload
        if (data == null) {
            sendJson(out, 200, "null")
        } else {
            transferPayload = null
            sendJson(out, 200, JSONObject.quote(data))
        }
    }

    private fun handleTransferSend(req: HttpRequest, out: OutputStream) {
        val body = JSONObject(String(req.body, StandardCharsets.UTF_8))
        val code = body.optString("code", "").trim().uppercase()
        if (transferCode == null || transferCode != code) {
            sendText(out, 404, "Alıcı kodu eşleşmedi.")
            return
        }
        transferPayload = body.optString("payload", "")
        sendJson(out, 200, JSONObject().put("ok", true).toString())
    }

    // ── Static Web Assets ──

    private fun handleStaticAsset(req: HttpRequest, out: OutputStream) {
        val cleanPath = req.path.trimStart('/').replace("..", "")
        val assetPath = if (cleanPath.isEmpty()) "www/index.html" else "www/$cleanPath"
        val resolved = try {
            context.assets.open(assetPath).use { it.readBytes() } to assetPath
        } catch (_: Exception) {
            try {
                context.assets.open("www/index.html").use { it.readBytes() } to "www/index.html"
            } catch (_: Exception) {
                sendText(out, 404, "Not Found")
                return
            }
        }
        val (bytes, finalPath) = resolved
        val mime = guessMime(finalPath)
        val cache = if (finalPath.contains("/assets/")) "public, max-age=31536000, immutable" else "no-cache"
        if (req.method == "HEAD") {
            writeHeaders(out, 200, mime, bytes.size.toLong(), mapOf("Cache-Control" to cache))
            out.flush()
        } else {
            sendResponse(out, 200, mime, bytes, mapOf("Cache-Control" to cache))
        }
    }

    private fun guessMime(path: String): String {
        val ext = path.substringAfterLast('.', "").lowercase()
        return when (ext) {
            "html" -> "text/html; charset=utf-8"
            "js", "mjs" -> "application/javascript; charset=utf-8"
            "css" -> "text/css; charset=utf-8"
            "svg" -> "image/svg+xml"
            "json" -> "application/json; charset=utf-8"
            "woff2" -> "font/woff2"
            "woff" -> "font/woff"
            "ttf" -> "font/ttf"
            "png" -> "image/png"
            "jpg", "jpeg" -> "image/jpeg"
            "webp" -> "image/webp"
            "ico" -> "image/x-icon"
            "vtt" -> "text/vtt; charset=utf-8"
            else -> "application/octet-stream"
        }
    }

    // ── Raw HTTP Writers ──

    private fun statusReason(code: Int): String = when (code) {
        200 -> "OK"
        204 -> "No Content"
        206 -> "Partial Content"
        400 -> "Bad Request"
        403 -> "Forbidden"
        404 -> "Not Found"
        416 -> "Range Not Satisfiable"
        500 -> "Internal Server Error"
        502 -> "Bad Gateway"
        else -> "OK"
    }

    private fun writeHeaders(
        out: OutputStream,
        code: Int,
        contentType: String,
        contentLength: Long,
        extra: Map<String, String> = emptyMap()
    ) {
        val sb = StringBuilder()
        sb.append("HTTP/1.1 ").append(code).append(" ").append(statusReason(code)).append("\r\n")
        sb.append("Content-Type: ").append(contentType).append("\r\n")
        if (contentLength >= 0) sb.append("Content-Length: ").append(contentLength).append("\r\n")
        sb.append("Access-Control-Allow-Origin: *\r\n")
        sb.append("Access-Control-Expose-Headers: Content-Disposition, Content-Length, Content-Range\r\n")
        sb.append("Connection: close\r\n")
        for ((k, v) in extra) {
            sb.append(k).append(": ").append(v).append("\r\n")
        }
        sb.append("\r\n")
        out.write(sb.toString().toByteArray(StandardCharsets.UTF_8))
    }

    private fun writeSseHeaders(out: OutputStream) {
        val sb = StringBuilder()
        sb.append("HTTP/1.1 200 OK\r\n")
        sb.append("Content-Type: text/event-stream; charset=utf-8\r\n")
        sb.append("Cache-Control: no-cache\r\n")
        sb.append("Connection: keep-alive\r\n")
        sb.append("Access-Control-Allow-Origin: *\r\n\r\n")
        out.write(sb.toString().toByteArray(StandardCharsets.UTF_8))
        out.flush()
    }

    private fun sendResponse(
        out: OutputStream,
        code: Int,
        contentType: String,
        bytes: ByteArray,
        extra: Map<String, String> = emptyMap()
    ) {
        writeHeaders(out, code, contentType, bytes.size.toLong(), extra)
        if (bytes.isNotEmpty()) out.write(bytes)
        out.flush()
    }

    private fun sendJson(out: OutputStream, code: Int, json: String) {
        sendResponse(out, code, "application/json; charset=utf-8", json.toByteArray(StandardCharsets.UTF_8))
    }

    private fun sendText(out: OutputStream, code: Int, text: String) {
        sendResponse(out, code, "text/plain; charset=utf-8", text.toByteArray(StandardCharsets.UTF_8))
    }

    private fun streamResponse(
        out: OutputStream,
        code: Int,
        contentType: String,
        contentLength: Long,
        extra: Map<String, String>,
        stream: InputStream?
    ) {
        writeHeaders(out, code, contentType, contentLength, extra)
        if (stream != null) {
            val buf = ByteArray(32768)
            while (true) {
                val n = stream.read(buf)
                if (n <= 0) break
                out.write(buf, 0, n)
            }
        }
        out.flush()
    }
}
