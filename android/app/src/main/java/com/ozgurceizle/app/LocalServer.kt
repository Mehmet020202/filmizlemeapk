package com.ozgurceizle.app

import android.content.Context
import android.os.Environment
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
import java.net.NetworkInterface
import java.net.ServerSocket
import java.net.Socket
import java.net.URI
import java.net.URLDecoder
import java.net.URLEncoder
import java.nio.charset.StandardCharsets
import java.security.SecureRandom
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean

class LocalServer(private val context: Context) {
    companion object {
        private const val CHROME_UA =
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
    }

    private val running = AtomicBoolean(false)
    private var serverSocket: ServerSocket? = null
    private val pool = Executors.newCachedThreadPool()
    private val downloadPool = Executors.newFixedThreadPool(6)
    private val random = SecureRandom()

    var port: Int = 0
        private set

    private val httpClient: OkHttpClient = OkHttpClient.Builder()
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
        .connectTimeout(15, TimeUnit.SECONDS)
        .readTimeout(35, TimeUnit.SECONDS)
        .writeTimeout(35, TimeUnit.SECONDS)
        .followRedirects(true)
        .followSslRedirects(true)
        .build()

    private val downloadDir: File by lazy {
        val base = context.getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS) ?: context.filesDir
        File(base, "ozgur-offline").apply { mkdirs() }
    }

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
        val file: File,
        val deleteAfterWatch: Boolean,
        val quality: String?,
        @Volatile var connections: Int,
        val createdAt: Long = System.currentTimeMillis(),
        @Volatile var status: String = "downloading",
        @Volatile var bytesDownloaded: Long = 0L,
        @Volatile var totalBytes: Long? = null,
        @Volatile var totalSegments: Int = 1,
        @Volatile var completedSegments: Int = 0,
        @Volatile var progress: Double = 0.0,
        @Volatile var error: String? = null,
        @Volatile var note: String? = null,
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
    }

    fun getDownloadFile(id: String): File? {
        val entry = downloadJobs[id] ?: return null
        return if (entry.file.exists()) entry.file else null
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

            val client = if (followRedirects) httpClient else noRedirectClient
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

    private fun buildUpstreamRequest(url: String, ref: String, rangeHeader: String? = null): Request {
        val rb = Request.Builder()
            .url(url)
            .header("User-Agent", CHROME_UA)
            .header("Accept", "*/*")
        if (ref.startsWith("http://") || ref.startsWith("https://")) {
            rb.header("Referer", ref)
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
        if (!rangeHeader.isNullOrBlank()) {
            rb.header("Range", rangeHeader)
        }
        return rb.build()
    }

    private fun rewriteHlsPlaylist(body: String, baseUrl: String, ref: String): String {
        fun wrap(rawRef: String): String {
            return try {
                val abs = URI(baseUrl).resolve(rawRef).toString()
                if (!abs.startsWith("http://") && !abs.startsWith("https://")) return rawRef
                val sb = StringBuilder("/api/ozgur/hls-proxy?")
                if (ref.isNotBlank()) {
                    sb.append("ref=").append(URLEncoder.encode(ref, "UTF-8")).append("&")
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
        if (!target.startsWith("http://") && !target.startsWith("https://")) {
            sendText(out, 400, "Geçersiz akış adresi")
            return
        }
        try {
            val upReq = buildUpstreamRequest(target, ref, req.headers["range"])
            streamClient.newCall(upReq).execute().use { resp ->
                if (!resp.isSuccessful && resp.code != 206) {
                    sendText(out, resp.code, "Kaynak sunucu yanıt vermedi")
                    return
                }
                val ct = (resp.header("Content-Type") ?: "").lowercase()
                val looksPlaylist = ct.contains("mpegurl") || ct.startsWith("text/") ||
                    Regex("""\.(?:m3u8|txt)(?:$|\?)""", RegexOption.IGNORE_CASE).containsMatchIn(target)
                if (looksPlaylist) {
                    val rawText = resp.body?.string() ?: ""
                    if (rawText.trimStart().startsWith("#EXTM3U", ignoreCase = true)) {
                        val rewritten = rewriteHlsPlaylist(rawText, resp.request.url.toString(), ref)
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

    // ── Downloads ──

    private fun unwrapTarget(rawUrl: String, rawRef: String?): Pair<String, String> {
        var url = rawUrl.trim()
        var ref = rawRef?.trim() ?: ""
        if (url.startsWith("/api/ozgur/hls-proxy?")) {
            val q = url.substringAfter("?")
            for (pair in q.split('&')) {
                val eq = pair.indexOf('=')
                if (eq <= 0) continue
                val k = URLDecoder.decode(pair.substring(0, eq), "UTF-8")
                val v = URLDecoder.decode(pair.substring(eq + 1), "UTF-8")
                if (k == "url" && v.isNotBlank()) url = v
                if (k == "ref" && ref.isBlank()) ref = v
            }
        }
        return url to ref
    }

    private fun isHlsUrl(url: String): Boolean {
        return Regex("""\.m3u8(?:$|\?)|/master\.txt(?:$|\?)""", RegexOption.IGNORE_CASE).containsMatchIn(url)
    }

    private fun sanitizeFilename(title: String, ext: String): String {
        val clean = title.replace(Regex("""[<>:"/\\|?*\x00-\x1f]"""), " ").replace(Regex("\\s+"), " ").trim().take(90)
        return "${clean.ifEmpty { "ozgurceizle-video" }}.$ext"
    }

    private fun handleFastDownload(req: HttpRequest, out: OutputStream) {
        val (targetUrl, ref) = unwrapTarget(req.query["url"] ?: "", req.query["referer"])
        val title = req.query["title"]?.trim().orEmpty().ifEmpty { "ozgurceizle-video" }
        if (!targetUrl.startsWith("http://") && !targetUrl.startsWith("https://")) {
            sendText(out, 400, "Geçersiz indirme bağlantısı")
            return
        }
        try {
            val upReq = buildUpstreamRequest(targetUrl, ref)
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
            val (url, ref) = unwrapTarget(body.optString("url", ""), body.optString("referer", ""))
            if (!url.startsWith("http://") && !url.startsWith("https://")) {
                sendText(out, 400, "Geçersiz adres")
                return
            }
            if (!isHlsUrl(url)) {
                var sizeBytes: Long? = null
                var acceptRanges = false
                try {
                    httpClient.newCall(buildUpstreamRequest(url, ref, "bytes=0-0")).execute().use { resp ->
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
                    .put("url", url)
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

            val variants = JSONArray()
            try {
                httpClient.newCall(buildUpstreamRequest(url, ref)).execute().use { resp ->
                    if (resp.isSuccessful) {
                        val lines = (resp.body?.string() ?: "").split(Regex("\\r?\\n")).map { it.trim() }.filter { it.isNotEmpty() }
                        var i = 0
                        while (i < lines.size) {
                            val line = lines[i]
                            if (line.startsWith("#EXT-X-STREAM-INF:") && i + 1 < lines.size && !lines[i + 1].startsWith("#")) {
                                val nextUrl = URI(url).resolve(lines[i + 1]).toString()
                                val bw = Regex("""BANDWIDTH=(\d+)""").find(line)?.groupValues?.get(1)?.toLongOrNull() ?: 0L
                                val h = Regex("""RESOLUTION=\d+x(\d+)""", RegexOption.IGNORE_CASE).find(line)?.groupValues?.get(1)?.toIntOrNull()
                                variants.put(
                                    JSONObject()
                                        .put("url", nextUrl)
                                        .put("label", if (h != null) "${h}p HLS" else "HLS Akışı")
                                        .put("height", h ?: JSONObject.NULL)
                                        .put("bandwidth", bw)
                                )
                                i += 2
                                continue
                            }
                            i++
                        }
                    }
                }
            } catch (_: Exception) {
            }
            if (variants.length() == 0) {
                variants.put(JSONObject().put("url", url).put("label", "Varsayılan HLS").put("height", 1080).put("bandwidth", 0))
            }
            val res = JSONObject()
                .put("kind", "hls")
                .put("sizeBytes", JSONObject.NULL)
                .put("acceptRanges", true)
                .put("variants", variants)
                .put("audio", JSONArray())
                .put("subtitles", JSONArray())
            sendJson(out, 200, res.toString())
        } catch (e: Exception) {
            sendText(out, 500, e.message ?: "Seçenekler alınamadı")
        }
    }

    private fun serializeJob(e: DownloadEntry): JSONObject {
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
            .put("progress", e.progress)
            .put("deleteAfterWatch", e.deleteAfterWatch)
            .put("error", e.error ?: JSONObject.NULL)
            .put("createdAt", e.createdAt)
            .put("quality", e.quality ?: JSONObject.NULL)
            .put("note", e.note ?: JSONObject.NULL)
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

    private fun resolveHlsSegments(url: String, ref: String): List<String> {
        fun parse(m3uUrl: String): Pair<List<String>, List<String>> {
            val text = httpClient.newCall(buildUpstreamRequest(m3uUrl, ref)).execute().use { resp ->
                if (!resp.isSuccessful) throw RuntimeException("HTTP ${resp.code}")
                resp.body?.string() ?: ""
            }
            val lines = text.split(Regex("\\r?\\n")).map { it.trim() }.filter { it.isNotEmpty() }
            val variants = ArrayList<String>()
            val segs = ArrayList<String>()
            var i = 0
            while (i < lines.size) {
                val l = lines[i]
                if (l.startsWith("#EXT-X-STREAM-INF:") && i + 1 < lines.size && !lines[i + 1].startsWith("#")) {
                    variants.add(URI(m3uUrl).resolve(lines[i + 1]).toString())
                    i += 2
                    continue
                } else if (!l.startsWith("#")) {
                    segs.add(URI(m3uUrl).resolve(l).toString())
                }
                i++
            }
            return variants to segs
        }
        val (variants, segs) = parse(url)
        if (variants.isNotEmpty()) {
            val (_, subSegs) = parse(variants.first())
            if (subSegs.isNotEmpty()) return subSegs
        }
        return segs
    }

    private fun handleDownloadStart(req: HttpRequest, out: OutputStream) {
        try {
            val body = JSONObject(String(req.body, StandardCharsets.UTF_8))
            val choice = body.optJSONObject("choice")
            val rawUrl = choice?.optString("variantUrl", "")?.takeIf { it.isNotBlank() } ?: body.optString("url", "")
            val rawRef = choice?.optString("referer", "")?.takeIf { it.isNotBlank() } ?: body.optString("referer", "")
            val (targetUrl, ref) = unwrapTarget(rawUrl, rawRef)
            if (!targetUrl.startsWith("http://") && !targetUrl.startsWith("https://")) {
                sendText(out, 400, "Geçersiz akış adresi")
                return
            }

            val id = body.optString("id", "").ifBlank { "dl-${System.currentTimeMillis()}" }
            val title = body.optString("title", "Video").ifBlank { "Video" }
            val isHls = isHlsUrl(targetUrl)
            val ext = if (isHls) "ts" else Regex("""\.([a-z0-9]{2,5})(?:[?#]|$)""", RegexOption.IGNORE_CASE)
                .find(targetUrl)?.groupValues?.get(1)?.lowercase() ?: "mp4"
            val outFile = File(downloadDir, "$id.$ext")
            val conns = (choice?.optInt("connections", 0)?.takeIf { it > 0 } ?: body.optInt("connections", 4)).coerceIn(2, 8)
            val quality = choice?.optString("quality", "")?.takeIf { it.isNotBlank() }

            val entry = DownloadEntry(
                id = id,
                title = title,
                file = outFile,
                deleteAfterWatch = body.optBoolean("deleteAfterWatch", false),
                quality = quality,
                connections = conns,
                note = if (isHls) "Android HLS Motoru • ${conns}x parça" else "Android Hızlı İndirme Motoru"
            )
            downloadJobs[id] = entry

            downloadPool.execute {
                try {
                    if (!isHls) {
                        streamClient.newCall(buildUpstreamRequest(targetUrl, ref)).execute().use { resp ->
                            if (!resp.isSuccessful) throw RuntimeException("HTTP ${resp.code}")
                            val total = resp.header("Content-Length")?.toLongOrNull()
                            entry.totalBytes = total
                            val input = resp.body?.byteStream() ?: throw RuntimeException("Boş yanıt")
                            FileOutputStream(outFile).use { fos ->
                                val buf = ByteArray(65536)
                                while (!entry.cancelled.get()) {
                                    val n = input.read(buf)
                                    if (n <= 0) break
                                    fos.write(buf, 0, n)
                                    entry.bytesDownloaded += n
                                    entry.progress = if (total != null && total > 0) {
                                        (entry.bytesDownloaded.toDouble() / total).coerceAtMost(0.995)
                                    } else 0.5
                                    updateDownloadSpeed(entry)
                                }
                            }
                        }
                    } else {
                        val segments = resolveHlsSegments(targetUrl, ref)
                        if (segments.isEmpty()) throw RuntimeException("HLS parçası bulunamadı")
                        entry.totalSegments = segments.size
                        FileOutputStream(outFile).use { fos ->
                            for ((idx, segUrl) in segments.withIndex()) {
                                if (entry.cancelled.get()) break
                                val bytes = streamClient.newCall(buildUpstreamRequest(segUrl, ref)).execute().use { r ->
                                    if (!r.isSuccessful) throw RuntimeException("Parça HTTP ${r.code}")
                                    r.body?.bytes() ?: ByteArray(0)
                                }
                                fos.write(bytes)
                                entry.bytesDownloaded += bytes.size
                                entry.completedSegments = idx + 1
                                entry.progress = (idx + 1).toDouble() / segments.size
                                updateDownloadSpeed(entry)
                            }
                        }
                    }

                    if (entry.cancelled.get()) {
                        entry.status = "cancelled"
                        outFile.delete()
                    } else {
                        entry.status = "completed"
                        entry.progress = 1.0
                        entry.speedBps = 0.0
                        entry.etaSec = 0L
                    }
                } catch (e: Exception) {
                    if (entry.cancelled.get()) {
                        entry.status = "cancelled"
                    } else {
                        entry.status = "failed"
                        entry.error = e.message ?: "İndirme başarısız"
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
