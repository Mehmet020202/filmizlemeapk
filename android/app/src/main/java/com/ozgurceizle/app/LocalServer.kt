package com.ozgurceizle.app

import android.content.Context
import android.media.MediaCodec
import android.media.MediaExtractor
import android.media.MediaFormat
import android.media.MediaMuxer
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
import java.util.concurrent.atomic.AtomicInteger
import javax.crypto.Cipher
import javax.crypto.spec.IvParameterSpec
import javax.crypto.spec.SecretKeySpec

class LocalServer(
    private val context: Context,
    private val onAutoSaveDownload: ((File, String, String) -> String?)? = null,
    private val onDownloadProgress: ((Int, Int, String, Int, String) -> Unit)? = null,
    private val onDownloadCompleted: ((String, String?) -> Unit)? = null
) {
    companion object {
        private const val CHROME_UA =
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
        private const val MAX_CONCURRENT_DOWNLOADS = 1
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

    private data class SavedSubtitle(
        val path: String,
        val label: String,
        val language: String
    )

    private class DownloadEntry(
        val id: String,
        val title: String,
        @Volatile var file: File,
        val deleteAfterWatch: Boolean,
        val saveToDevice: Boolean,
        val quality: String?,
        @Volatile var connections: Int,
        val targetUrl: String = "",
        val referer: String = "",
        val cookie: String = "",
        val bodyUrl: String = "",
        val bodyRef: String = "",
        val requestedConnections: Int = connections,
        val audioRequests: List<Triple<String, String, String>> = emptyList(),
        val subRequests: MutableList<Triple<String, String, String>> = mutableListOf(),
        val createdAt: Long = System.currentTimeMillis(),
        @Volatile var status: String = "queued",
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
        val paused: AtomicBoolean = AtomicBoolean(false),
        val workerRunning: AtomicBoolean = AtomicBoolean(false),
        val subtitles: MutableList<SavedSubtitle> = mutableListOf(),
        @Volatile var lastSampleAt: Long = System.currentTimeMillis(),
        @Volatile var lastSampleBytes: Long = 0L,
        @Volatile var resumedSegmentsDone: Int = 0,
        @Volatile var hlsPhase: String = "video",
        @Volatile var directTotalBytes: Long = 0L,
        @Volatile var directPartCount: Int = 0,
        @Volatile var partProgressBytes: LongArray = LongArray(0),
        @Volatile var lastCheckpointAt: Long = 0L
    )

    private val remoteSessions = ConcurrentHashMap<String, RemoteSession>()
    private val watchRooms = ConcurrentHashMap<String, WatchRoom>()
    private val downloadJobs = ConcurrentHashMap<String, DownloadEntry>()
    private val queueLock = Any()
    private val downloadQueue = ArrayDeque<String>()
    private val activeDownloadIds = LinkedHashSet<String>()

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

    fun hasActiveOrPausedDownloads(): Boolean {
        return downloadJobs.values.any {
            it.status == "queued" || it.status == "downloading" || it.status == "converting" || it.status == "paused"
        }
    }

    private fun formatSpeedShort(bps: Double): String {
        if (!bps.isFinite() || bps <= 0.0) return ""
        return when {
            bps >= 1024 * 1024 -> String.format("%.1f MB/sn", bps / (1024.0 * 1024.0))
            bps >= 1024 -> String.format("%.0f KB/sn", bps / 1024.0)
            else -> "${bps.toInt()} B/sn"
        }
    }

    private fun notifyForegroundState() {
        val cb = onDownloadProgress ?: return
        val active = downloadJobs.values.filter {
            it.status == "queued" || it.status == "downloading" || it.status == "converting"
        }
        val paused = downloadJobs.values.filter { it.status == "paused" }
        val primary = active.firstOrNull() ?: paused.firstOrNull()
        val pct = if (primary != null) (primary.progress * 100.0).toInt().coerceIn(0, 100) else 0
        val speed = if (primary != null && primary.status == "downloading") formatSpeedShort(primary.speedBps) else ""
        cb.invoke(active.size, paused.size, primary?.title ?: "", pct, speed)
    }

    private fun enqueueDownload(entry: DownloadEntry) {
        synchronized(queueLock) {
            entry.cancelled.set(false)
            entry.paused.set(false)
            entry.error = null
            if (!activeDownloadIds.contains(entry.id) && !downloadQueue.contains(entry.id)) {
                entry.status = "queued"
                entry.speedBps = 0.0
                entry.etaSec = null
                entry.note = if (activeDownloadIds.size >= MAX_CONCURRENT_DOWNLOADS) {
                    "Sırada bekliyor…"
                } else {
                    "İndirme hazırlanıyor…"
                }
                downloadQueue.addLast(entry.id)
            }
        }
        saveDownloadsIndex()
        notifyForegroundState()
        pumpDownloadQueue()
    }

    private fun pumpDownloadQueue() {
        val toStart = ArrayList<DownloadEntry>()
        synchronized(queueLock) {
            while (activeDownloadIds.size < MAX_CONCURRENT_DOWNLOADS && downloadQueue.isNotEmpty()) {
                val nextId = downloadQueue.removeFirst()
                val entry = downloadJobs[nextId] ?: continue
                if (entry.cancelled.get() || entry.paused.get() || entry.status == "completed") continue
                if (!entry.workerRunning.compareAndSet(false, true)) continue
                activeDownloadIds.add(nextId)
                entry.status = "downloading"
                entry.lastSampleAt = System.currentTimeMillis()
                entry.lastSampleBytes = entry.bytesDownloaded
                toStart.add(entry)
            }
        }
        if (toStart.isNotEmpty()) {
            notifyForegroundState()
            for (entry in toStart) {
                downloadPool.execute {
                    try {
                        executeDownloadJob(entry)
                    } finally {
                        synchronized(queueLock) {
                            activeDownloadIds.remove(entry.id)
                            entry.workerRunning.set(false)
                        }
                        saveDownloadsIndex()
                        notifyForegroundState()
                        pumpDownloadQueue()
                    }
                }
            }
        }
    }

    private fun maybeSaveCheckpoint(entry: DownloadEntry, force: Boolean = false) {
        val now = System.currentTimeMillis()
        if (force || now - entry.lastCheckpointAt >= 2500L) {
            entry.lastCheckpointAt = now
            saveDownloadsIndex()
        }
    }

    private fun serializeTriples(items: List<Triple<String, String, String>>): JSONArray {
        val arr = JSONArray()
        for ((u, n, l) in items) {
            arr.put(JSONObject().put("url", u).put("name", n).put("language", l))
        }
        return arr
    }

    private fun deserializeTriples(arr: JSONArray?): MutableList<Triple<String, String, String>> {
        val list = mutableListOf<Triple<String, String, String>>()
        if (arr == null) return list
        for (i in 0 until arr.length()) {
            val o = arr.optJSONObject(i) ?: continue
            val u = o.optString("url", "").trim()
            if (u.isNotBlank()) {
                list.add(Triple(u, o.optString("name", ""), o.optString("language", "")))
            }
        }
        return list
    }

    @Synchronized
    private fun saveDownloadsIndex() {
        try {
            downloadDir.mkdirs()
            val arr = JSONArray()
            for (entry in downloadJobs.values.sortedByDescending { it.createdAt }) {
                val isCompleted = entry.status == "completed" && entry.file.exists()
                val isResumable = entry.targetUrl.isNotBlank() &&
                    entry.status in setOf("queued", "downloading", "paused", "converting", "failed")
                if (!isCompleted && !isResumable) continue
                val obj = serializeJob(entry)
                obj.put("targetUrl", entry.targetUrl)
                obj.put("referer", entry.referer)
                obj.put("cookie", entry.cookie)
                obj.put("bodyUrl", entry.bodyUrl)
                obj.put("bodyRef", entry.bodyRef)
                obj.put("saveToDevice", entry.saveToDevice)
                obj.put("requestedConnections", entry.requestedConnections)
                obj.put("resumedSegmentsDone", entry.resumedSegmentsDone)
                obj.put("hlsPhase", entry.hlsPhase)
                obj.put("directTotalBytes", entry.directTotalBytes)
                obj.put("directPartCount", entry.directPartCount)
                val partArr = JSONArray()
                for (pb in entry.partProgressBytes) partArr.put(pb)
                obj.put("partProgressBytes", partArr)
                obj.put("audioRequests", serializeTriples(entry.audioRequests))
                obj.put("subRequests", serializeTriples(entry.subRequests))
                arr.put(obj)
            }
            val tmp = File(downloadDir, "downloads-index.json.tmp")
            tmp.writeText(arr.toString(), StandardCharsets.UTF_8)
            if (!tmp.renameTo(indexFile)) {
                indexFile.writeText(arr.toString(), StandardCharsets.UTF_8)
                try { tmp.delete() } catch (_: Exception) {}
            }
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
                val savedStatus = o.optString("status", "completed")
                val targetUrl = o.optString("targetUrl", "")
                if (savedStatus == "completed" && !file.exists()) continue
                if (savedStatus != "completed" && targetUrl.isBlank()) continue

                val subsList = mutableListOf<SavedSubtitle>()
                val subsArr = o.optJSONArray("subtitles")
                if (subsArr != null) {
                    for (si in 0 until subsArr.length()) {
                        val so = subsArr.optJSONObject(si) ?: continue
                        val sp = so.optString("path", "")
                        if (sp.isNotBlank() && File(sp).exists()) {
                            subsList.add(
                                SavedSubtitle(
                                    path = sp,
                                    label = so.optString("label", "Altyazı").ifBlank { "Altyazı" },
                                    language = so.optString("language", "tr").ifBlank { "tr" }
                                )
                            )
                        }
                    }
                }
                val partArr = o.optJSONArray("partProgressBytes")
                val partProgress = if (partArr != null) {
                    LongArray(partArr.length()) { idx -> partArr.optLong(idx, 0L) }
                } else LongArray(0)
                val reqConns = o.optInt("requestedConnections", o.optInt("connections", 8)).coerceIn(2, 12)
                val restoredStatus = if (savedStatus == "completed") {
                    "completed"
                } else if (savedStatus == "failed") {
                    "failed"
                } else {
                    "paused"
                }
                val restoredPaused = restoredStatus == "paused"
                val restoredNote = when (restoredStatus) {
                    "completed" -> o.optString("note", "").takeIf { it.isNotBlank() }
                    "paused" -> "Kaldığı yerden devam etmeye hazır"
                    else -> o.optString("note", "").takeIf { it.isNotBlank() }
                }
                val entry = DownloadEntry(
                    id = id,
                    title = o.optString("title", "Video"),
                    file = file,
                    deleteAfterWatch = o.optBoolean("deleteAfterWatch", false),
                    saveToDevice = o.optBoolean("saveToDevice", true),
                    quality = o.optString("quality", "").takeIf { it.isNotBlank() },
                    connections = o.optInt("connections", reqConns).coerceIn(1, 12),
                    targetUrl = targetUrl,
                    referer = o.optString("referer", ""),
                    cookie = o.optString("cookie", ""),
                    bodyUrl = o.optString("bodyUrl", ""),
                    bodyRef = o.optString("bodyRef", ""),
                    requestedConnections = reqConns,
                    audioRequests = deserializeTriples(o.optJSONArray("audioRequests")),
                    subRequests = deserializeTriples(o.optJSONArray("subRequests")),
                    createdAt = o.optLong("createdAt", if (file.exists()) file.lastModified() else System.currentTimeMillis()),
                    status = restoredStatus,
                    bytesDownloaded = if (restoredStatus == "completed") file.length() else o.optLong("bytesDownloaded", 0L),
                    totalBytes = if (restoredStatus == "completed") file.length() else o.optLong("totalBytes", -1L).takeIf { it > 0L },
                    totalSegments = o.optInt("totalSegments", 1).coerceAtLeast(1),
                    completedSegments = if (restoredStatus == "completed") o.optInt("totalSegments", 1) else o.optInt("completedSegments", 0),
                    chunkProgress = DoubleArray(reqConns) { if (restoredStatus == "completed") 1.0 else o.optDouble("progress", 0.0) },
                    progress = if (restoredStatus == "completed") 1.0 else o.optDouble("progress", 0.0).coerceIn(0.0, 0.99),
                    error = o.optString("error", "").takeIf { it.isNotBlank() },
                    note = restoredNote,
                    savedPath = o.optString("savedPath", "").takeIf { it.isNotBlank() },
                    paused = AtomicBoolean(restoredPaused),
                    subtitles = subsList,
                    resumedSegmentsDone = o.optInt("resumedSegmentsDone", 0).coerceAtLeast(0),
                    hlsPhase = o.optString("hlsPhase", "video").ifBlank { "video" },
                    directTotalBytes = o.optLong("directTotalBytes", 0L).coerceAtLeast(0L),
                    directPartCount = o.optInt("directPartCount", 0).coerceAtLeast(0),
                    partProgressBytes = partProgress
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
                req.path == "/api/ozgur/downloads/pause" && req.method == "POST" -> handleDownloadPause(req, out)
                req.path == "/api/ozgur/downloads/resume" && req.method == "POST" -> handleDownloadResume(req, out)
                req.path == "/api/ozgur/downloads/delete" && req.method == "POST" -> handleDownloadDelete(req, out)
                req.path == "/api/ozgur/downloads/play" && req.method == "POST" -> handleDownloadPlay(req, out)
                req.path.startsWith("/api/ozgur/downloads/sub/") && req.method == "GET" -> {
                    val tail = req.path.removePrefix("/api/ozgur/downloads/sub/")
                    val segs = tail.split('/')
                    val id = URLDecoder.decode(segs.getOrNull(0) ?: "", "UTF-8")
                    val idx = segs.getOrNull(1)?.toIntOrNull() ?: 0
                    handleServeDownloadSubtitle(out, id, idx)
                }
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

    private fun fetchBytesWithRetry(
        url: String,
        ref: String,
        retries: Int = 5,
        cookie: String = "",
        rangeHeader: String? = null,
        throttleHits: AtomicInteger? = null
    ): ByteArray {
        var lastErr: Exception? = null
        val maxAttempts = retries.coerceAtLeast(1)
        val urlOrigin = try {
            val u = URI(url)
            "${u.scheme}://${u.host}${if (u.port > 0) ":${u.port}" else ""}/"
        } catch (_: Exception) {
            ""
        }
        for (attempt in 0 until maxAttempts) {
            val useRef = when {
                attempt == maxAttempts - 1 && maxAttempts >= 4 -> ""
                attempt == maxAttempts - 2 && maxAttempts >= 4 && urlOrigin.isNotBlank() -> urlOrigin
                else -> ref
            }
            val includeOrigin = useRef.isNotBlank() && (attempt % 2 == 0)
            try {
                streamClient.newCall(buildUpstreamRequest(url, useRef, rangeHeader, includeOrigin, cookie)).execute().use { resp ->
                    if (resp.isSuccessful || resp.code == 206) {
                        val ct = (resp.header("Content-Type") ?: "").lowercase()
                        if (ct.contains("text/html") || ct.contains("application/xhtml")) {
                            throttleHits?.incrementAndGet()
                            lastErr = RuntimeException("Segment yerine HTML sayfası döndü")
                            return@use
                        }
                        val expectedLen = if (resp.header("Content-Encoding").isNullOrBlank()) {
                            resp.header("Content-Length")?.toLongOrNull() ?: -1L
                        } else -1L
                        val rawBytes = resp.body?.bytes() ?: ByteArray(0)
                        if (rawBytes.isEmpty()) {
                            throttleHits?.incrementAndGet()
                            lastErr = RuntimeException("Boş segment yanıtı")
                            return@use
                        }
                        if (expectedLen > 0L && rawBytes.size.toLong() < expectedLen) {
                            throttleHits?.incrementAndGet()
                            lastErr = RuntimeException("Eksik segment (${rawBytes.size}/$expectedLen bayt)")
                            return@use
                        }
                        // Reject HTML error bodies served with generic Content-Type
                        if (rawBytes.size >= 15) {
                            val head = String(rawBytes, 0, minOf(rawBytes.size, 64), StandardCharsets.UTF_8).trimStart().lowercase()
                            if (head.startsWith("<!doctype html") || head.startsWith("<html")) {
                                throttleHits?.incrementAndGet()
                                lastErr = RuntimeException("Segment yerine HTML hata yanıtı döndü")
                                return@use
                            }
                        }
                        // If a byte range was requested but upstream returned HTTP 200 (full file), slice locally
                        if (!rangeHeader.isNullOrBlank() && resp.code == 200) {
                            val m = Regex("""bytes=(\d+)-(\d+)""").find(rangeHeader)
                            if (m != null) {
                                val rStart = m.groupValues[1].toIntOrNull() ?: 0
                                val rEnd = m.groupValues[2].toIntOrNull() ?: (rawBytes.size - 1)
                                if (rStart >= 0 && rEnd >= rStart && rEnd < rawBytes.size) {
                                    return rawBytes.copyOfRange(rStart, rEnd + 1)
                                }
                            }
                        }
                        return rawBytes
                    } else {
                        if (resp.code == 429 || resp.code == 503 || resp.code == 509 || resp.code == 403) {
                            throttleHits?.incrementAndGet()
                        }
                        lastErr = RuntimeException("HTTP ${resp.code}")
                    }
                }
            } catch (e: Exception) {
                throttleHits?.incrementAndGet()
                lastErr = e
            }
            if (attempt + 1 < maxAttempts) {
                try {
                    val delayMs = when (attempt) {
                        0 -> 300L
                        1 -> 700L
                        2 -> 1300L
                        else -> 2000L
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
        val sequence: Int,
        val byteRange: String? = null,
        val discontinuity: Boolean = false
    )

    private data class HlsVariant(
        val url: String,
        val label: String,
        val height: Int?,
        val bandwidth: Long,
        val audioGroupId: String? = null
    )

    private data class HlsAudioTrack(
        val url: String,
        val name: String,
        val language: String,
        val groupId: String,
        val isDefault: Boolean
    )

    private data class HlsSubtitle(
        val url: String,
        val name: String,
        val language: String,
        val isDefault: Boolean
    )

    private data class ParsedHls(
        val variants: List<HlsVariant>,
        val segments: List<HlsSegment>,
        val initMapUrl: String?,
        val initMapByteRange: String?,
        val totalDurationSec: Double,
        val audioTracks: List<HlsAudioTrack>,
        val subtitles: List<HlsSubtitle>
    )

    private fun vttToSrt(raw: String): String {
        val cleaned = raw.replace("\r\n", "\n").replace("\r", "\n")
            .replace(Regex("""^\s*WEBVTT[^\n]*\n+""", RegexOption.IGNORE_CASE), "")
            .replace(Regex("""(\d{2}:\d{2}:\d{2})\.(\d{3})"""), "$1,$2")
            .replace(Regex("""(?m)^(\d{2}:\d{2})\.(\d{3})"""), "00:$1,$2")
        val blocks = cleaned.trim().split(Regex("""\n{2,}""")).filter { it.contains("-->") }
        val sb = StringBuilder()
        var idx = 1
        for (b in blocks) {
            val lines = b.lines().map { it.trim() }.filter { it.isNotEmpty() }
            val cueIdx = lines.indexOfFirst { it.contains("-->") }
            if (cueIdx < 0) continue
            val timeLine = lines[cueIdx].replace(Regex("""\s+(?:align|position|line|size):[^\s]+""", RegexOption.IGNORE_CASE), "")
            val textLines = lines.drop(cueIdx + 1)
            if (textLines.isEmpty()) continue
            sb.append(idx++).append("\r\n")
            sb.append(timeLine).append("\r\n")
            for (tl in textLines) {
                sb.append(tl.replace(Regex("""<[^>]+>"""), "")).append("\r\n")
            }
            sb.append("\r\n")
        }
        return sb.toString()
    }

    private fun probeContentLengthQuick(url: String, ref: String, ck: String): Long? {
        try {
            httpClient.newCall(buildUpstreamRequest(url, ref, "bytes=0-0", true, ck)).execute().use { resp ->
                if (resp.code == 206) {
                    val cr = resp.header("Content-Range") ?: ""
                    return Regex("""/(\d+)$""").find(cr)?.groupValues?.get(1)?.toLongOrNull()
                }
                if (resp.isSuccessful) {
                    return resp.header("Content-Length")?.toLongOrNull()
                }
            }
        } catch (_: Exception) {
        }
        return null
    }

    private fun stripFakeImagePrefixIfTs(data: ByteArray): ByteArray {
        if (data.size < 376) return data
        fun hasSyncAt(pos: Int): Boolean {
            if (pos + 188 >= data.size) return false
            if (data[pos] != 0x47.toByte() || data[pos + 188] != 0x47.toByte()) return false
            return if (pos + 376 < data.size) data[pos + 376] == 0x47.toByte() else true
        }
        // Already starts with MPEG-TS sync byte 0x47
        if (hasSyncAt(0)) return data
        // Many streaming CDNs prepend a fake PNG/JPEG/GIF/BMP header (up to several KB) before TS packets
        val scanLimit = minOf(data.size - 189, 16384)
        for (i in 1..scanLimit) {
            if (hasSyncAt(i)) {
                return data.copyOfRange(i, data.size)
            }
        }
        return data
    }

    private fun parseM3u8Content(baseUrl: String, rawText: String): ParsedHls {
        val lines = rawText.split(Regex("\\r?\\n")).map { it.trim() }.filter { it.isNotEmpty() }
        val variants = ArrayList<HlsVariant>()
        val segments = ArrayList<HlsSegment>()
        val audioTracks = ArrayList<HlsAudioTrack>()
        val subtitles = ArrayList<HlsSubtitle>()
        var initMapUrl: String? = null
        var initMapByteRange: String? = null
        var currentKeyUrl: String? = null
        var currentIvHex: String? = null
        var mediaSeq = 0
        var segIdx = 0
        var totalDurationSec = 0.0
        var pendingByteRange: String? = null
        var pendingDiscontinuity = false
        var lastByteRangeEnd = 0L

        fun resolvePlaylistUri(raw: String): String {
            val (unwrapped, _, _) = unwrapTarget(raw, null)
            return resolveUrlSafe(baseUrl, unwrapped)
        }

        var i = 0
        while (i < lines.size) {
            val line = lines[i]
            when {
                line.startsWith("#EXT-X-MEDIA-SEQUENCE:") -> {
                    mediaSeq = line.substringAfter(':').trim().toIntOrNull() ?: 0
                }
                line.startsWith("#EXTINF:") -> {
                    val dur = line.substringAfter(':').substringBefore(',').trim().toDoubleOrNull()
                    if (dur != null && dur > 0.0) totalDurationSec += dur
                }
                line.startsWith("#EXT-X-MEDIA:") && line.contains("TYPE=AUDIO", ignoreCase = true) -> {
                    val uriM = Regex("""URI="([^"]+)"""").find(line)
                    if (uriM != null) {
                        val audioUrl = resolvePlaylistUri(uriM.groupValues[1])
                        val name = Regex("""NAME="([^"]+)"""").find(line)?.groupValues?.get(1) ?: "Ses"
                        val lang = Regex("""LANGUAGE="([^"]+)"""").find(line)?.groupValues?.get(1) ?: ""
                        val groupId = Regex("""GROUP-ID="([^"]+)"""").find(line)?.groupValues?.get(1) ?: ""
                        val isDef = line.contains("DEFAULT=YES", ignoreCase = true) ||
                            line.contains("AUTOSELECT=YES", ignoreCase = true)
                        audioTracks.add(HlsAudioTrack(audioUrl, name, lang, groupId, isDef))
                    }
                }
                line.startsWith("#EXT-X-MEDIA:") && line.contains("TYPE=SUBTITLES", ignoreCase = true) -> {
                    val uriM = Regex("""URI="([^"]+)"""").find(line)
                    if (uriM != null) {
                        val subUrl = resolvePlaylistUri(uriM.groupValues[1])
                        val name = Regex("""NAME="([^"]+)"""").find(line)?.groupValues?.get(1) ?: "Altyazı"
                        val lang = Regex("""LANGUAGE="([^"]+)"""").find(line)?.groupValues?.get(1) ?: "tr"
                        val isDef = line.contains("DEFAULT=YES", ignoreCase = true)
                        subtitles.add(HlsSubtitle(subUrl, name, lang, isDef))
                    }
                }
                line.startsWith("#EXT-X-MAP:") -> {
                    val uriM = Regex("""URI="([^"]+)"""").find(line)
                    if (uriM != null) {
                        initMapUrl = resolvePlaylistUri(uriM.groupValues[1])
                        val brM = Regex("""BYTERANGE="([^"]+)"""").find(line)
                        if (brM != null) {
                            val parts = brM.groupValues[1].trim().split('@')
                            val len = parts[0].toLongOrNull()
                            if (len != null && len > 0) {
                                val start = parts.getOrNull(1)?.toLongOrNull() ?: 0L
                                val end = start + len - 1
                                initMapByteRange = "bytes=$start-$end"
                            }
                        } else {
                            initMapByteRange = null
                        }
                    }
                }
                line == "#EXT-X-DISCONTINUITY" -> {
                    if (segments.isNotEmpty()) {
                        pendingDiscontinuity = true
                    }
                }
                line.startsWith("#EXT-X-BYTERANGE:") -> {
                    val spec = line.substringAfter(':').trim()
                    val parts = spec.split('@')
                    val len = parts[0].toLongOrNull()
                    if (len != null && len > 0) {
                        val start = parts.getOrNull(1)?.toLongOrNull() ?: lastByteRangeEnd
                        val end = start + len - 1
                        lastByteRangeEnd = end + 1
                        pendingByteRange = "bytes=$start-$end"
                    }
                }
                line.startsWith("#EXT-X-KEY:") -> {
                    val method = Regex("""METHOD=([^,\s]+)""").find(line)?.groupValues?.get(1)?.uppercase() ?: "NONE"
                    if (method == "NONE") {
                        currentKeyUrl = null
                        currentIvHex = null
                    } else if (method == "AES-128") {
                        val uriM = Regex("""URI="([^"]+)"""").find(line)
                        currentKeyUrl = uriM?.groupValues?.get(1)?.let { resolvePlaylistUri(it) }
                        currentIvHex = Regex("""IV=0[xX]([0-9a-fA-F]+)""").find(line)?.groupValues?.get(1)
                    }
                }
                line.startsWith("#EXT-X-STREAM-INF:") -> {
                    if (i + 1 < lines.size && !lines[i + 1].startsWith("#")) {
                        val nextUrl = resolvePlaylistUri(lines[i + 1])
                        val bw = Regex("""BANDWIDTH=(\d+)""").find(line)?.groupValues?.get(1)?.toLongOrNull() ?: 0L
                        val h = Regex("""RESOLUTION=\d+x(\d+)""", RegexOption.IGNORE_CASE).find(line)?.groupValues?.get(1)?.toIntOrNull()
                        val audioGrp = Regex("""AUDIO="([^"]+)"""").find(line)?.groupValues?.get(1)
                        val label = when {
                            h != null -> "${h}p"
                            bw > 0 -> "${(bw / 1000)} kbps"
                            else -> "HD Akış"
                        }
                        variants.add(HlsVariant(nextUrl, label, h, bw, audioGrp))
                        i += 2
                        continue
                    }
                }
                !line.startsWith("#") -> {
                    val segUrl = resolvePlaylistUri(line)
                    segments.add(
                        HlsSegment(
                            url = segUrl,
                            keyUrl = currentKeyUrl,
                            ivHex = currentIvHex,
                            sequence = mediaSeq + segIdx,
                            byteRange = pendingByteRange,
                            discontinuity = pendingDiscontinuity
                        )
                    )
                    pendingByteRange = null
                    pendingDiscontinuity = false
                    segIdx++
                }
            }
            i++
        }
        variants.sortByDescending { it.height ?: (it.bandwidth / 1000L).toInt() }
        return ParsedHls(variants, segments, initMapUrl, initMapByteRange, totalDurationSec, audioTracks, subtitles)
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

            // Probe as HLS (handles .m3u8, master.txt, AND extensionless HLS playlists) + estimate MB/GB size!
            val variants = JSONArray()
            val audioArr = JSONArray()
            val subtitlesArr = JSONArray()
            var isHls = looksLikeHlsUrl(url)
            var estimatedTotalBytes: Long? = null
            var durationSec = 0.0
            try {
                val (finalUrl, text) = fetchTextWithRetry(url, ref, ck)
                if (text.trimStart().startsWith("#EXTM3U", ignoreCase = true)) {
                    isHls = true
                    val parsed = parseM3u8Content(finalUrl, text)
                    for (aud in parsed.audioTracks) {
                        audioArr.put(
                            JSONObject()
                                .put("url", wrapProxyTarget(aud.url, ref, ck))
                                .put("name", aud.name)
                                .put("language", aud.language)
                                .put("isDefault", aud.isDefault)
                        )
                    }
                    for (sub in parsed.subtitles) {
                        subtitlesArr.put(
                            JSONObject()
                                .put("url", wrapProxyTarget(sub.url, ref, ck))
                                .put("name", sub.name)
                                .put("language", sub.language)
                                .put("isDefault", sub.isDefault)
                        )
                    }
                    if (parsed.variants.isNotEmpty()) {
                        // Probe top variant playlist to compute total duration & accurate per-variant MB/GB estimate!
                        var topSegCount = 0
                        var topSampleSegUrl: String? = null
                        try {
                            val (vFinal, vText) = fetchTextWithRetry(parsed.variants[0].url, ref, ck)
                            if (vText.trimStart().startsWith("#EXTM3U", ignoreCase = true)) {
                                val vp = parseM3u8Content(vFinal, vText)
                                durationSec = vp.totalDurationSec
                                topSegCount = vp.segments.size
                                if (vp.segments.isNotEmpty()) {
                                    topSampleSegUrl = vp.segments[vp.segments.size / 2].url
                                }
                            }
                        } catch (_: Exception) {
                        }
                        var sampledTopBytes: Long? = null
                        if (parsed.variants[0].bandwidth <= 0L && topSegCount > 0 && !topSampleSegUrl.isNullOrBlank()) {
                            val segLen = probeContentLengthQuick(topSampleSegUrl, ref, ck)
                            if (segLen != null && segLen > 0L) {
                                sampledTopBytes = segLen * topSegCount
                            }
                        }
                        for ((idx, v) in parsed.variants.withIndex()) {
                            val wrappedUrl = wrapProxyTarget(v.url, ref, ck)
                            val vEstBytes = when {
                                v.bandwidth > 0L && durationSec > 0.0 -> ((v.bandwidth / 8.0) * durationSec).toLong()
                                idx == 0 && sampledTopBytes != null -> sampledTopBytes
                                else -> null
                            }
                            if (idx == 0 && vEstBytes != null && vEstBytes > 0L) {
                                estimatedTotalBytes = vEstBytes
                            }
                            variants.put(
                                JSONObject()
                                    .put("url", wrappedUrl)
                                    .put("label", v.label)
                                    .put("height", v.height ?: JSONObject.NULL)
                                    .put("bandwidth", v.bandwidth)
                                    .put("sizeBytes", vEstBytes ?: JSONObject.NULL)
                            )
                        }
                    } else if (parsed.segments.isNotEmpty()) {
                        durationSec = parsed.totalDurationSec
                        val midSeg = parsed.segments[parsed.segments.size / 2].url
                        val segLen = probeContentLengthQuick(midSeg, ref, ck)
                        if (segLen != null && segLen > 0L) {
                            estimatedTotalBytes = segLen * parsed.segments.size
                        }
                    }
                }
            } catch (_: Exception) {
            }

            if (isHls) {
                if (variants.length() == 0) {
                    variants.put(
                        JSONObject()
                            .put("url", wrapProxyTarget(url, ref, ck))
                            .put("label", "HD Video")
                            .put("height", 1080)
                            .put("bandwidth", 0)
                            .put("sizeBytes", estimatedTotalBytes ?: JSONObject.NULL)
                    )
                }
                val res = JSONObject()
                    .put("kind", "hls")
                    .put("sizeBytes", estimatedTotalBytes ?: JSONObject.NULL)
                    .put("durationSec", if (durationSec > 0.0) durationSec else JSONObject.NULL)
                    .put("acceptRanges", true)
                    .put("variants", variants)
                    .put("audio", audioArr)
                    .put("subtitles", subtitlesArr)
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
        val subsArr = JSONArray()
        synchronized(e.subtitles) {
            for (s in e.subtitles) {
                subsArr.put(
                    JSONObject()
                        .put("path", s.path)
                        .put("label", s.label)
                        .put("language", s.language)
                )
            }
        }
        return JSONObject()
            .put("id", e.id)
            .put("title", e.title)
            .put("kind", "offline")
            .put("status", e.status)
            .put("filePath", e.file.absolutePath)
            .put("subtitlePath", e.subtitles.firstOrNull()?.path ?: JSONObject.NULL)
            .put("subtitles", subsArr)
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
            notifyForegroundState()
        }
    }

    private data class HlsPlan(
        val segments: List<HlsSegment>,
        val initMapUrl: String?,
        val initMapByteRange: String?,
        val totalDurationSec: Double,
        val audioTracks: List<HlsAudioTrack>,
        val subtitles: List<HlsSubtitle>
    )

    private fun resolveHlsPlan(url: String, ref: String, ck: String = ""): HlsPlan {
        val (firstFinal, firstText) = fetchTextWithRetry(url, ref, ck)
        if (!firstText.trimStart().startsWith("#EXTM3U", ignoreCase = true)) {
            throw RuntimeException("Geçerli HLS oynatma listesi alınamadı")
        }
        val first = parseM3u8Content(firstFinal, firstText)
        if (first.variants.isNotEmpty()) {
            var lastErr: Exception? = null
            for (v in first.variants) {
                try {
                    val (secFinal, secText) = fetchTextWithRetry(v.url, ref, ck)
                    if (secText.trimStart().startsWith("#EXTM3U", ignoreCase = true)) {
                        val second = parseM3u8Content(secFinal, secText)
                        if (second.segments.isNotEmpty()) {
                            val matchingAudio = if (!v.audioGroupId.isNullOrBlank()) {
                                first.audioTracks.filter { it.groupId == v.audioGroupId }.ifEmpty { first.audioTracks }
                            } else {
                                first.audioTracks
                            }
                            return HlsPlan(
                                segments = second.segments,
                                initMapUrl = second.initMapUrl,
                                initMapByteRange = second.initMapByteRange,
                                totalDurationSec = second.totalDurationSec,
                                audioTracks = matchingAudio + second.audioTracks,
                                subtitles = first.subtitles + second.subtitles
                            )
                        }
                    }
                } catch (e: Exception) {
                    lastErr = e
                }
            }
            if (first.segments.isEmpty()) throw lastErr ?: RuntimeException("HLS kalite akışı açılamadı")
        }
        return HlsPlan(
            segments = first.segments,
            initMapUrl = first.initMapUrl,
            initMapByteRange = first.initMapByteRange,
            totalDurationSec = first.totalDurationSec,
            audioTracks = first.audioTracks,
            subtitles = first.subtitles
        )
    }

    private fun downloadHlsSegmentsToFile(
        entry: DownloadEntry,
        segments: List<HlsSegment>,
        initMapUrl: String?,
        initMapByteRange: String?,
        outFile: File,
        ref: String,
        ck: String,
        conns: Int,
        progressStart: Double,
        progressEnd: Double,
        resumeFromSegment: Int = 0,
        globalSegBase: Int = 0
    ) {
        val isFmp4 = !initMapUrl.isNullOrBlank()
        val keyCache = HashMap<String, ByteArray>()
        val canResume = resumeFromSegment > 0 && resumeFromSegment < segments.size && outFile.exists() && outFile.length() > 0L
        val startOffset = if (canResume) resumeFromSegment else 0
        var activeConns = conns.coerceIn(2, 12)
        var cleanBatches = 0
        var throttleLevel = 0
        val throttleHits = AtomicInteger(0)

        FileOutputStream(outFile, canResume).use { fos ->
            if (!canResume && !initMapUrl.isNullOrBlank()) {
                val initBytes = fetchBytesWithRetry(initMapUrl, ref, 4, ck, initMapByteRange, throttleHits)
                fos.write(initBytes)
                entry.bytesDownloaded += initBytes.size
            }

            var offset = startOffset
            while (offset < segments.size && !entry.cancelled.get() && !entry.paused.get()) {
                val batchEnd = minOf(segments.size, offset + activeConns)
                val batch = segments.subList(offset, batchEnd)
                throttleHits.set(0)

                for (seg in batch) {
                    val kUrl = seg.keyUrl ?: continue
                    if (!keyCache.containsKey(kUrl)) {
                        keyCache[kUrl] = fetchBytesWithRetry(kUrl, ref, 4, ck, null, throttleHits)
                    }
                }

                val tasks = batch.map { seg ->
                    Callable<ByteArray> {
                        if (entry.cancelled.get()) throw RuntimeException("İptal edildi")
                        val raw = fetchBytesWithRetry(seg.url, ref, 5, ck, seg.byteRange, throttleHits)
                        val kUrl = seg.keyUrl
                        val decrypted = if (kUrl != null) {
                            val keyBytes = keyCache[kUrl]
                            if (keyBytes != null && keyBytes.size == 16) {
                                decryptAes128(raw, keyBytes, seg.ivHex, seg.sequence)
                            } else raw
                        } else raw
                        if (isFmp4) decrypted else stripFakeImagePrefixIfTs(decrypted)
                    }
                }

                val futures = tasks.map { segmentPool.submit(it) }
                for ((bIdx, fut) in futures.withIndex()) {
                    if (entry.cancelled.get()) break
                    val chunk = fut.get()
                    fos.write(chunk)
                    val absIdx = offset + bIdx
                    entry.bytesDownloaded += chunk.size
                    entry.completedSegments = globalSegBase + absIdx + 1
                    entry.resumedSegmentsDone = globalSegBase + absIdx + 1
                    val localRatio = (absIdx + 1).toDouble() / segments.size.coerceAtLeast(1)
                    entry.progress = (progressStart + localRatio * (progressEnd - progressStart)).coerceIn(0.0, 0.99)
                    val slot = absIdx % activeConns.coerceAtLeast(1)
                    val slotsTotal = ((segments.size + activeConns - 1) / activeConns.coerceAtLeast(1)).coerceAtLeast(1)
                    val slotDone = (absIdx / activeConns.coerceAtLeast(1)) + 1
                    if (slot < entry.chunkProgress.size) {
                        entry.chunkProgress[slot] = (slotDone.toDouble() / slotsTotal).coerceAtMost(1.0)
                    }
                    updateDownloadSpeed(entry)
                }
                fos.flush()
                offset = batchEnd
                maybeSaveCheckpoint(entry)

                // Adaptive CDN throttling: step down concurrency on 429/503/HTML/reset, gently recover when stable
                val hits = throttleHits.get()
                if (hits > 0 && !entry.cancelled.get() && !entry.paused.get()) {
                    cleanBatches = 0
                    throttleLevel = (throttleLevel + 1).coerceAtMost(5)
                    val nextConns = maxOf(2, (activeConns + 1) / 2)
                    if (nextConns < activeConns) {
                        activeConns = nextConns
                        entry.connections = activeConns
                        entry.note = "CDN hız limiti algılandı • ${activeConns}x bağlantıya uyarlandı"
                    }
                    try {
                        Thread.sleep((throttleLevel * 500L).coerceAtMost(2500L))
                    } catch (_: InterruptedException) {
                        break
                    }
                } else if (hits == 0) {
                    cleanBatches++
                    if (cleanBatches >= 8 && activeConns < conns) {
                        activeConns = minOf(conns, activeConns + 1)
                        cleanBatches = 0
                        throttleLevel = maxOf(0, throttleLevel - 1)
                        entry.connections = activeConns
                        entry.note = "IDM Paralel HLS Motoru • ${activeConns}x bağlantı"
                    }
                }
            }
        }
        if (entry.paused.get()) {
            maybeSaveCheckpoint(entry, force = true)
        }
    }

    /**
     * Copies all samples from a single MediaExtractor track into MediaMuxer while handling:
     * - Non-zero initial PTS (rebases to initialOffsetUs)
     * - B-frame PTS reordering on video tracks (without crushing timestamps)
     * - Mid-stream PTS resets / discontinuities (backward jump > 1.5s or forward gap > 10s)
     * Returns the resulting end timestamp in microseconds.
     */
    private fun copyTrackSamples(
        ext: MediaExtractor,
        muxer: MediaMuxer,
        outTrack: Int,
        buf: ByteBuffer,
        info: MediaCodec.BufferInfo,
        isAudio: Boolean,
        initialOffsetUs: Long = 0L
    ): Long {
        var runBasePts = -1L
        var maxRawPtsInRun = -1L
        var timelineOffsetUs = initialOffsetUs
        var maxOutPts = initialOffsetUs
        var lastAudioPts = initialOffsetUs - 1L
        var typicalDeltaUs = if (isAudio) 21_333L else 33_333L
        var sampleCount = 0L

        while (true) {
            buf.clear()
            val sampleSize = ext.readSampleData(buf, 0)
            if (sampleSize < 0) break
            val rawPts = ext.sampleTime
            if (rawPts < 0L) {
                ext.advance()
                continue
            }

            if (runBasePts < 0L) {
                runBasePts = rawPts
                maxRawPtsInRun = rawPts
            } else if (rawPts < maxRawPtsInRun - 1_500_000L || rawPts > maxRawPtsInRun + 10_000_000L) {
                // PTS reset / wrap / discontinuity detected: continue smoothly from maxOutPts
                timelineOffsetUs = maxOutPts + typicalDeltaUs
                runBasePts = rawPts
                maxRawPtsInRun = rawPts
            } else if (rawPts > maxRawPtsInRun) {
                val delta = rawPts - maxRawPtsInRun
                if (delta in 1_000L..200_000L) {
                    typicalDeltaUs = delta
                }
                maxRawPtsInRun = rawPts
            }

            var outPts = (timelineOffsetUs + (rawPts - runBasePts)).coerceAtLeast(0L)
            if (isAudio && outPts <= lastAudioPts) {
                outPts = lastAudioPts + 1L
            }
            if (isAudio) lastAudioPts = outPts
            if (outPts > maxOutPts) maxOutPts = outPts

            val extFlags = ext.sampleFlags
            var codecFlags = 0
            if ((extFlags and MediaExtractor.SAMPLE_FLAG_SYNC) != 0) {
                codecFlags = codecFlags or MediaCodec.BUFFER_FLAG_KEY_FRAME
            }
            if ((extFlags and MediaExtractor.SAMPLE_FLAG_PARTIAL_FRAME) != 0) {
                codecFlags = codecFlags or MediaCodec.BUFFER_FLAG_PARTIAL_FRAME
            }
            info.offset = 0
            info.size = sampleSize
            info.presentationTimeUs = outPts
            info.flags = codecFlags
            muxer.writeSampleData(outTrack, buf, info)
            sampleCount++
            ext.advance()
        }
        return if (sampleCount > 0L) maxOutPts + typicalDeltaUs else initialOffsetUs
    }

    /**
     * Remuxes one or more muxed MPEG-TS files (e.g. split at #EXT-X-DISCONTINUITY) into a single
     * clean MP4 with accurate container duration and continuous timestamps.
     * Returns true only if the resulting MP4 is valid and matches expectedDurationSec (>= 85%).
     */
    private fun remuxTsPartsToMp4(tsParts: List<File>, outMp4: File, expectedDurationSec: Double): Boolean {
        if (tsParts.isEmpty()) return false
        var muxer: MediaMuxer? = null
        var muxerStarted = false
        val totalSrcBytes = tsParts.sumOf { it.length() }
        if (totalSrcBytes < 4096L) return false
        try {
            // Inspect first part to configure muxer tracks
            var firstVideoFormat: MediaFormat? = null
            var firstAudioFormat: MediaFormat? = null
            val probeExt = MediaExtractor()
            try {
                probeExt.setDataSource(tsParts[0].absolutePath)
                for (i in 0 until probeExt.trackCount) {
                    val fmt = probeExt.getTrackFormat(i)
                    val mime = fmt.getString(MediaFormat.KEY_MIME) ?: ""
                    if (firstVideoFormat == null && mime.startsWith("video/")) firstVideoFormat = fmt
                    if (firstAudioFormat == null && mime.startsWith("audio/")) firstAudioFormat = fmt
                }
            } finally {
                try { probeExt.release() } catch (_: Exception) {}
            }
            if (firstVideoFormat == null) return false

            muxer = MediaMuxer(outMp4.absolutePath, MediaMuxer.OutputFormat.MUXER_OUTPUT_MPEG_4)
            val outVideoTrack = muxer.addTrack(firstVideoFormat)
            val outAudioTrack = firstAudioFormat?.let { muxer.addTrack(it) } ?: -1
            muxer.start()
            muxerStarted = true

            val buf = ByteBuffer.allocate(1024 * 1024)
            val info = MediaCodec.BufferInfo()
            var videoOffsetUs = 0L
            var audioOffsetUs = 0L

            for (partFile in tsParts) {
                if (!partFile.exists() || partFile.length() == 0L) continue
                // Copy video track from this part
                val vExt = MediaExtractor()
                try {
                    vExt.setDataSource(partFile.absolutePath)
                    var vIdx = -1
                    for (i in 0 until vExt.trackCount) {
                        val mime = vExt.getTrackFormat(i).getString(MediaFormat.KEY_MIME) ?: ""
                        if (mime.startsWith("video/")) { vIdx = i; break }
                    }
                    if (vIdx >= 0) {
                        vExt.selectTrack(vIdx)
                        videoOffsetUs = copyTrackSamples(vExt, muxer, outVideoTrack, buf, info, isAudio = false, initialOffsetUs = videoOffsetUs)
                    }
                } finally {
                    try { vExt.release() } catch (_: Exception) {}
                }

                // Copy audio track from this part (if present)
                if (outAudioTrack >= 0) {
                    val aExt = MediaExtractor()
                    try {
                        aExt.setDataSource(partFile.absolutePath)
                        var aIdx = -1
                        for (i in 0 until aExt.trackCount) {
                            val mime = aExt.getTrackFormat(i).getString(MediaFormat.KEY_MIME) ?: ""
                            if (mime.startsWith("audio/")) { aIdx = i; break }
                        }
                        if (aIdx >= 0) {
                            aExt.selectTrack(aIdx)
                            audioOffsetUs = copyTrackSamples(aExt, muxer, outAudioTrack, buf, info, isAudio = true, initialOffsetUs = audioOffsetUs)
                        }
                    } finally {
                        try { aExt.release() } catch (_: Exception) {}
                    }
                }
            }

            try { if (muxerStarted) { muxer.stop(); muxerStarted = false } } catch (_: Exception) { return false }
            try { muxer.release(); muxer = null } catch (_: Exception) {}

            val muxedDurationSec = videoOffsetUs / 1_000_000.0
            if (!outMp4.exists() || outMp4.length() < 4096L) {
                try { outMp4.delete() } catch (_: Exception) {}
                return false
            }
            // Safety guard: never accept a truncated remux (e.g. MediaExtractor stopped mid-stream)
            if (expectedDurationSec > 10.0 && muxedDurationSec < expectedDurationSec * 0.85) {
                try { outMp4.delete() } catch (_: Exception) {}
                return false
            }
            if (expectedDurationSec <= 10.0 && outMp4.length() < (totalSrcBytes * 0.65).toLong()) {
                try { outMp4.delete() } catch (_: Exception) {}
                return false
            }
            return true
        } catch (_: Exception) {
            try { outMp4.delete() } catch (_: Exception) {}
            return false
        } finally {
            try { if (muxerStarted) muxer?.stop() } catch (_: Exception) {}
            try { muxer?.release() } catch (_: Exception) {}
        }
    }

    private fun remuxVideoAndAudioToMp4(
        videoFile: File,
        audioFile: File,
        outMp4: File,
        expectedDurationSec: Double = 0.0
    ): Boolean {
        var videoExt: MediaExtractor? = null
        var audioExt: MediaExtractor? = null
        var muxer: MediaMuxer? = null
        var muxerStarted = false
        try {
            videoExt = MediaExtractor().apply { setDataSource(videoFile.absolutePath) }
            audioExt = MediaExtractor().apply { setDataSource(audioFile.absolutePath) }

            var videoTrackIdx = -1
            var videoFormat: MediaFormat? = null
            for (i in 0 until videoExt.trackCount) {
                val fmt = videoExt.getTrackFormat(i)
                val mime = fmt.getString(MediaFormat.KEY_MIME) ?: ""
                if (mime.startsWith("video/")) {
                    videoTrackIdx = i
                    videoFormat = fmt
                    break
                }
            }

            var audioTrackIdx = -1
            var audioFormat: MediaFormat? = null
            for (i in 0 until audioExt.trackCount) {
                val fmt = audioExt.getTrackFormat(i)
                val mime = fmt.getString(MediaFormat.KEY_MIME) ?: ""
                if (mime.startsWith("audio/")) {
                    audioTrackIdx = i
                    audioFormat = fmt
                    break
                }
            }

            if (videoTrackIdx < 0 || videoFormat == null || audioTrackIdx < 0 || audioFormat == null) {
                return false
            }

            videoExt.selectTrack(videoTrackIdx)
            audioExt.selectTrack(audioTrackIdx)

            muxer = MediaMuxer(outMp4.absolutePath, MediaMuxer.OutputFormat.MUXER_OUTPUT_MPEG_4)
            val outVideoTrack = muxer.addTrack(videoFormat)
            val outAudioTrack = muxer.addTrack(audioFormat)
            muxer.start()
            muxerStarted = true

            val buf = ByteBuffer.allocate(1024 * 1024)
            val info = MediaCodec.BufferInfo()

            val videoEndUs = copyTrackSamples(videoExt, muxer, outVideoTrack, buf, info, isAudio = false, initialOffsetUs = 0L)
            copyTrackSamples(audioExt, muxer, outAudioTrack, buf, info, isAudio = true, initialOffsetUs = 0L)

            try { if (muxerStarted) { muxer.stop(); muxerStarted = false } } catch (_: Exception) { return false }
            try { muxer.release(); muxer = null } catch (_: Exception) {}

            val muxedDurationSec = videoEndUs / 1_000_000.0
            if (expectedDurationSec > 10.0 && muxedDurationSec < expectedDurationSec * 0.85) {
                try { outMp4.delete() } catch (_: Exception) {}
                return false
            }
            return outMp4.exists() && outMp4.length() > 1024L
        } catch (_: Exception) {
            try { outMp4.delete() } catch (_: Exception) {}
            return false
        } finally {
            try { if (muxerStarted) muxer?.stop() } catch (_: Exception) {}
            try { muxer?.release() } catch (_: Exception) {}
            try { videoExt?.release() } catch (_: Exception) {}
            try { audioExt?.release() } catch (_: Exception) {}
        }
    }

    private fun fetchSubtitleAsVtt(rawUrl: String, ref: String, ck: String): String {
        val (sUrl, sRef, sCk) = unwrapTarget(rawUrl, ref)
        if (!sUrl.startsWith("http://") && !sUrl.startsWith("https://")) return ""
        val effRef = sRef.ifBlank { ref }
        val effCk = sCk.ifBlank { ck }
        val (finalUrl, text) = fetchTextWithRetry(sUrl, effRef, effCk)
        if (text.isBlank()) return ""
        // Handle segmented HLS subtitle playlist (#EXTM3U)
        if (text.trimStart().startsWith("#EXTM3U", ignoreCase = true)) {
            val parsed = parseM3u8Content(finalUrl, text)
            val sb = StringBuilder("WEBVTT\n\n")
            for (seg in parsed.segments.take(600)) {
                try {
                    val (_, chunk) = fetchTextWithRetry(seg.url, effRef, effCk)
                    val body = chunk.replace(Regex("""^\s*WEBVTT[^\n]*\n+""", RegexOption.IGNORE_CASE), "").trim()
                    if (body.isNotEmpty()) sb.append(body).append("\n\n")
                } catch (_: Exception) {
                }
            }
            return sb.toString()
        }
        return srtToVtt(text)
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

    private fun probeDirectFileRange(
        url: String,
        ref: String,
        ck: String
    ): Triple<Long, Boolean, Pair<String, Boolean>>? {
        val strategies = listOf(Pair(ref, true), Pair(ref, false), Pair("", false))
        for ((useRef, includeOrigin) in strategies) {
            try {
                httpClient.newCall(buildUpstreamRequest(url, useRef, "bytes=0-0", includeOrigin, ck)).execute().use { resp ->
                    val ct = (resp.header("Content-Type") ?: "").lowercase()
                    if (ct.contains("text/html") || ct.contains("mpegurl")) return@use
                    if (resp.code == 206) {
                        val cr = resp.header("Content-Range") ?: ""
                        val total = Regex("""/(\d+)$""").find(cr)?.groupValues?.get(1)?.toLongOrNull()
                        if (total != null && total > 0L) {
                            return Triple(total, true, Pair(useRef, includeOrigin))
                        }
                    } else if (resp.isSuccessful) {
                        val len = resp.header("Content-Length")?.toLongOrNull() ?: -1L
                        return Triple(len, false, Pair(useRef, includeOrigin))
                    }
                }
            } catch (_: Exception) {
            }
        }
        return null
    }

    private fun downloadDirectMultiPartIdm(
        entry: DownloadEntry,
        mp4File: File,
        targetUrl: String,
        useRef: String,
        includeOrigin: Boolean,
        ck: String,
        totalSize: Long,
        partsCount: Int,
        throttleHits: AtomicInteger = AtomicInteger(0)
    ): Boolean {
        val canResume = entry.directTotalBytes == totalSize &&
            entry.directPartCount in 2..8 &&
            entry.partProgressBytes.size == entry.directPartCount &&
            mp4File.exists() &&
            mp4File.length() == totalSize

        val parts = if (canResume) entry.directPartCount else partsCount.coerceIn(2, 8)
        entry.connections = parts
        entry.totalSegments = parts
        entry.totalBytes = totalSize
        entry.directTotalBytes = totalSize
        entry.directPartCount = parts
        if (!canResume) {
            entry.partProgressBytes = LongArray(parts) { 0L }
            entry.chunkProgress = DoubleArray(parts) { 0.0 }
        } else {
            entry.chunkProgress = DoubleArray(parts) { 0.0 }
        }
        entry.note = if (canResume) {
            "IDM Çoklu Parça (${parts}x) • Kaldığı yerden devam ediyor"
        } else {
            "IDM Çoklu Parça (${parts}x paralel bağlantı)"
        }

        val partBytes = if (canResume) entry.partProgressBytes.copyOf() else LongArray(parts) { 0L }
        val bytesLock = Any()

        if (!canResume) {
            RandomAccessFile(mp4File, "rw").use { raf ->
                raf.setLength(totalSize)
            }
        }

        val chunkSize = totalSize / parts
        for (idx in 0 until parts) {
            val rangeStart = idx * chunkSize
            val rangeEnd = if (idx == parts - 1) totalSize - 1L else ((idx + 1) * chunkSize) - 1L
            val expectedLen = rangeEnd - rangeStart + 1L
            entry.chunkProgress[idx] = (partBytes[idx].toDouble() / expectedLen).coerceIn(0.0, 1.0)
        }
        entry.bytesDownloaded = partBytes.sum()
        entry.progress = (entry.bytesDownloaded.toDouble() / totalSize).coerceIn(0.0, 0.995)

        val tasks = (0 until parts).map { idx ->
            val rangeStart = idx * chunkSize
            val rangeEnd = if (idx == parts - 1) totalSize - 1L else ((idx + 1) * chunkSize) - 1L
            val expectedLen = rangeEnd - rangeStart + 1L
            Callable<Boolean> {
                var written = partBytes[idx]
                var lastErr: Exception? = null
                for (attempt in 0 until 5) {
                    if (entry.cancelled.get() || entry.paused.get()) return@Callable false
                    val curStart = rangeStart + written
                    if (curStart > rangeEnd) return@Callable true
                    try {
                        val req = buildUpstreamRequest(targetUrl, useRef, "bytes=$curStart-$rangeEnd", includeOrigin, ck)
                        streamClient.newCall(req).execute().use { resp ->
                            val ct = (resp.header("Content-Type") ?: "").lowercase()
                            if (ct.contains("text/html") || ct.contains("application/xhtml")) {
                                throttleHits.incrementAndGet()
                                lastErr = RuntimeException("Video parçası yerine HTML sayfası döndü")
                                return@use
                            }
                            if (resp.code == 206) {
                                val cr = resp.header("Content-Range") ?: ""
                                if (cr.isNotBlank() && !cr.startsWith("bytes $curStart-", ignoreCase = true)) {
                                    lastErr = RuntimeException("Sunucu yanlış bayt aralığı döndürdü ($cr)")
                                    return@use
                                }
                            } else if (!(resp.isSuccessful && curStart == 0L)) {
                                if (resp.code == 429 || resp.code == 503 || resp.code == 509 || resp.code == 403) {
                                    throttleHits.incrementAndGet()
                                }
                                lastErr = RuntimeException("HTTP ${resp.code}")
                                return@use
                            }
                            val input = resp.body?.byteStream() ?: throw RuntimeException("Boş gövde")
                            RandomAccessFile(mp4File, "rw").use { raf ->
                                raf.seek(curStart)
                                val buf = ByteArray(65536)
                                while (!entry.cancelled.get() && !entry.paused.get() && written < expectedLen) {
                                    val maxRead = minOf(buf.size.toLong(), expectedLen - written).toInt()
                                    val n = input.read(buf, 0, maxRead)
                                    if (n <= 0) break
                                    raf.write(buf, 0, n)
                                    written += n
                                    synchronized(bytesLock) {
                                        partBytes[idx] = written
                                        entry.partProgressBytes = partBytes.copyOf()
                                        val sum = partBytes.sum()
                                        entry.bytesDownloaded = sum
                                        entry.chunkProgress[idx] = (written.toDouble() / expectedLen).coerceAtMost(1.0)
                                        entry.progress = (sum.toDouble() / totalSize).coerceAtMost(0.995)
                                        updateDownloadSpeed(entry)
                                        maybeSaveCheckpoint(entry)
                                    }
                                }
                            }
                        }
                        if (entry.paused.get()) return@Callable false
                        if (written >= expectedLen) return@Callable true
                    } catch (ex: Exception) {
                        throttleHits.incrementAndGet()
                        lastErr = ex
                    }
                    try {
                        Thread.sleep((attempt + 1) * 500L)
                    } catch (_: InterruptedException) {
                        return@Callable false
                    }
                }
                if (entry.paused.get()) return@Callable false
                throw lastErr ?: RuntimeException("Parça #${idx + 1} indirilemedi")
            }
        }

        return try {
            val futures = tasks.map { segmentPool.submit(it) }
            var allOk = true
            for (f in futures) {
                if (!f.get()) allOk = false
            }
            synchronized(bytesLock) {
                entry.partProgressBytes = partBytes.copyOf()
            }
            if (entry.paused.get()) {
                maybeSaveCheckpoint(entry, force = true)
                return false
            }
            if (allOk && partBytes.sum() == totalSize && mp4File.length() == totalSize) {
                entry.completedSegments = parts
                true
            } else {
                false
            }
        } catch (_: Exception) {
            if (entry.paused.get()) {
                maybeSaveCheckpoint(entry, force = true)
            }
            false
        }
    }

    private fun cleanupTempDownloadFiles(id: String, keepFile: File? = null) {
        try {
            val files = downloadDir.listFiles() ?: return
            for (f in files) {
                if (keepFile != null && f.absolutePath == keepFile.absolutePath) continue
                if (f.name.startsWith("$id-part-") ||
                    f.name.startsWith("$id-video.") ||
                    f.name.startsWith("$id-audio.")
                ) {
                    try { f.delete() } catch (_: Exception) {}
                }
            }
        } catch (_: Exception) {
        }
    }

    private fun executeDownloadJob(entry: DownloadEntry) {
        val id = entry.id
        val targetUrl = entry.targetUrl
        val ref = entry.referer
        val ck = entry.cookie
        val bodyUrl = entry.bodyUrl
        val bodyRef = entry.bodyRef
        val conns = entry.requestedConnections.coerceIn(2, 12)
        val audioRequests = entry.audioRequests
        val subRequests = entry.subRequests
        val extGuess = if (looksLikeHlsUrl(targetUrl)) "ts" else Regex("""\.([a-z0-9]{2,5})(?:[?#]|$)""", RegexOption.IGNORE_CASE)
            .find(targetUrl)?.groupValues?.get(1)?.lowercase() ?: "mp4"

        try {
            downloadDir.mkdirs()
            val isHls = detectIfPlaylist(targetUrl, ref, ck)
            val hlsDiscoveredSubs = ArrayList<HlsSubtitle>()
            if (isHls) {
                entry.note = "HLS akışı çözümleniyor…"
                val plan = resolveHlsPlan(targetUrl, ref, ck)
                val segments = plan.segments
                val initMapUrl = plan.initMapUrl
                val initMapByteRange = plan.initMapByteRange
                hlsDiscoveredSubs.addAll(plan.subtitles)
                if (segments.isEmpty()) throw RuntimeException("HLS parçası bulunamadı")

                // Determine separate audio playlist URL (either chosen by user or discovered from master playlist)
                var selectedAudioUrl: String? = audioRequests.firstOrNull()?.first
                if (selectedAudioUrl.isNullOrBlank()) {
                    var candidateAudios = plan.audioTracks
                    if (candidateAudios.isEmpty() && bodyUrl.isNotBlank()) {
                        try {
                            val (mUrl, mRef, mCk) = unwrapTarget(bodyUrl, bodyRef)
                            if (mUrl != targetUrl && mUrl.startsWith("http")) {
                                val (mFinal, mText) = fetchTextWithRetry(mUrl, mRef.ifBlank { ref }, mCk.ifBlank { ck })
                                if (mText.trimStart().startsWith("#EXTM3U", ignoreCase = true)) {
                                    val mp = parseM3u8Content(mFinal, mText)
                                    candidateAudios = mp.audioTracks
                                    if (hlsDiscoveredSubs.isEmpty()) hlsDiscoveredSubs.addAll(mp.subtitles)
                                }
                            }
                        } catch (_: Exception) {
                        }
                    }
                    if (candidateAudios.isNotEmpty()) {
                        val trAudio = candidateAudios.firstOrNull {
                            Regex("tr|türk|turk|dublaj", RegexOption.IGNORE_CASE).containsMatchIn("${it.language} ${it.name}")
                        }
                        val defAudio = candidateAudios.firstOrNull { it.isDefault }
                        selectedAudioUrl = (trAudio ?: defAudio ?: candidateAudios.first()).url
                    }
                }

                // Resolve separate audio segments if present
                var audioPlan: HlsPlan? = null
                if (!selectedAudioUrl.isNullOrBlank()) {
                    try {
                        val (aUrl, aRef, aCk) = unwrapTarget(selectedAudioUrl, ref)
                        if (aUrl.startsWith("http://") || aUrl.startsWith("https://")) {
                            val ap = resolveHlsPlan(aUrl, aRef.ifBlank { ref }, aCk.ifBlank { ck })
                            if (ap.segments.isNotEmpty()) audioPlan = ap
                        }
                    } catch (_: Exception) {
                    }
                }

                val isFmp4 = !initMapUrl.isNullOrBlank()
                if (audioPlan != null) {
                    val videoTmp = File(downloadDir, if (isFmp4) "$id-video.mp4" else "$id-video.ts")
                    val audioIsFmp4 = !audioPlan.initMapUrl.isNullOrBlank()
                    val audioTmp = File(downloadDir, if (audioIsFmp4) "$id-audio.mp4" else "$id-audio.ts")
                    val mergedMp4 = File(downloadDir, "$id.mp4")
                    entry.file = mergedMp4
                    entry.totalSegments = segments.size + audioPlan.segments.size

                    val videoDoneAlready = entry.resumedSegmentsDone >= segments.size && videoTmp.exists() && videoTmp.length() > 0L
                    if (!videoDoneAlready) {
                        entry.hlsPhase = "video"
                        val videoResume = entry.resumedSegmentsDone.coerceIn(0, segments.size)
                        if (videoResume == 0) {
                            entry.bytesDownloaded = 0L
                            entry.completedSegments = 0
                        }
                        entry.note = if (videoResume > 0) "Video kaldığı yerden devam ediyor…" else "Video indiriliyor • ${conns}x bağlantı"
                        downloadHlsSegmentsToFile(
                            entry, segments, initMapUrl, initMapByteRange, videoTmp, ref, ck, conns,
                            0.0, 0.84, resumeFromSegment = videoResume, globalSegBase = 0
                        )
                    }

                    if (!entry.cancelled.get() && !entry.paused.get()) {
                        entry.hlsPhase = "audio"
                        val audioResume = (entry.resumedSegmentsDone - segments.size).coerceIn(0, audioPlan.segments.size)
                        entry.note = if (audioResume > 0) "Ses kanalı kaldığı yerden devam ediyor…" else "Ses kanalı indiriliyor…"
                        notifyForegroundState()
                        val (_, aRef, aCk) = unwrapTarget(selectedAudioUrl!!, ref)
                        if (audioResume < audioPlan.segments.size || !audioTmp.exists() || audioTmp.length() == 0L) {
                            downloadHlsSegmentsToFile(
                                entry, audioPlan.segments, audioPlan.initMapUrl, audioPlan.initMapByteRange,
                                audioTmp, aRef.ifBlank { ref }, aCk.ifBlank { ck }, conns.coerceAtMost(8),
                                0.84, 0.95, resumeFromSegment = audioResume, globalSegBase = segments.size
                            )
                        }
                    }

                    if (entry.paused.get() && !entry.cancelled.get()) {
                        entry.status = "paused"
                        entry.speedBps = 0.0
                        entry.etaSec = null
                        entry.note = "Duraklatıldı • Kaldığı yerden devam edilebilir"
                        maybeSaveCheckpoint(entry, force = true)
                        return
                    }

                    if (!entry.cancelled.get()) {
                        entry.status = "converting"
                        entry.note = "Video ve ses birleştiriliyor (MP4)…"
                        entry.progress = 0.97
                        notifyForegroundState()
                        val muxed = remuxVideoAndAudioToMp4(videoTmp, audioTmp, mergedMp4, plan.totalDurationSec)
                        if (muxed) {
                            try { videoTmp.delete() } catch (_: Exception) {}
                            try { audioTmp.delete() } catch (_: Exception) {}
                            entry.file = mergedMp4
                        } else {
                            try { audioTmp.delete() } catch (_: Exception) {}
                            entry.file = videoTmp
                        }
                    } else {
                        try { videoTmp.delete() } catch (_: Exception) {}
                        try { audioTmp.delete() } catch (_: Exception) {}
                    }
                } else if (isFmp4) {
                    val outFile = File(downloadDir, "$id.mp4")
                    entry.file = outFile
                    entry.totalSegments = segments.size
                    val resumeSeg = entry.resumedSegmentsDone.coerceIn(0, segments.size)
                    if (resumeSeg == 0) {
                        entry.bytesDownloaded = 0L
                        entry.completedSegments = 0
                    }
                    entry.note = if (resumeSeg > 0) {
                        "Kaldığı yerden devam ediyor • ${conns}x bağlantı"
                    } else {
                        "IDM Paralel HLS Motoru • ${conns}x bağlantı"
                    }
                    downloadHlsSegmentsToFile(
                        entry, segments, initMapUrl, initMapByteRange, outFile, ref, ck, conns,
                        0.0, 0.99, resumeFromSegment = resumeSeg, globalSegBase = 0
                    )
                    if (entry.paused.get() && !entry.cancelled.get()) {
                        entry.status = "paused"
                        entry.speedBps = 0.0
                        entry.etaSec = null
                        entry.note = "Duraklatıldı • Kaldığı yerden devam edilebilir"
                        maybeSaveCheckpoint(entry, force = true)
                        return
                    }
                } else {
                    // Standard muxed MPEG-TS HLS stream with discontinuity splitting & persistent resume
                    val segmentGroups = ArrayList<List<HlsSegment>>()
                    var currentGroup = ArrayList<HlsSegment>()
                    for (seg in segments) {
                        if (seg.discontinuity && currentGroup.isNotEmpty()) {
                            segmentGroups.add(currentGroup)
                            currentGroup = ArrayList()
                        }
                        currentGroup.add(seg)
                    }
                    if (currentGroup.isNotEmpty()) segmentGroups.add(currentGroup)

                    val partFiles = ArrayList<File>()
                    val finalMp4 = File(downloadDir, "$id.mp4")
                    val fallbackTs = File(downloadDir, "$id.ts")
                    entry.file = finalMp4
                    entry.totalSegments = segments.size
                    val initialResume = entry.resumedSegmentsDone.coerceIn(0, segments.size)
                    if (initialResume == 0) {
                        entry.bytesDownloaded = 0L
                        entry.completedSegments = 0
                    }
                    entry.note = if (initialResume > 0) {
                        "Kaldığı yerden devam ediyor • ${conns}x bağlantı"
                    } else {
                        "IDM Paralel HLS Motoru • ${conns}x bağlantı"
                    }

                    val totalSegs = segments.size.coerceAtLeast(1)
                    var segsDoneBefore = 0
                    for ((gIdx, grp) in segmentGroups.withIndex()) {
                        if (entry.cancelled.get() || entry.paused.get()) break
                        val partFile = if (segmentGroups.size == 1) fallbackTs else File(downloadDir, "$id-part-$gIdx.ts")
                        partFiles.add(partFile)
                        val groupEndGlobal = segsDoneBefore + grp.size
                        val alreadyDoneThisGroup = entry.resumedSegmentsDone >= groupEndGlobal &&
                            partFile.exists() && partFile.length() > 0L
                        if (!alreadyDoneThisGroup) {
                            val localResume = (entry.resumedSegmentsDone - segsDoneBefore).coerceIn(0, grp.size)
                            val pStart = (segsDoneBefore.toDouble() / totalSegs) * 0.94
                            val pEnd = (groupEndGlobal.toDouble() / totalSegs) * 0.94
                            downloadHlsSegmentsToFile(
                                entry, grp, null, null, partFile, ref, ck, conns, pStart, pEnd,
                                resumeFromSegment = localResume, globalSegBase = segsDoneBefore
                            )
                        }
                        segsDoneBefore = groupEndGlobal
                    }

                    if (entry.paused.get() && !entry.cancelled.get()) {
                        entry.status = "paused"
                        entry.speedBps = 0.0
                        entry.etaSec = null
                        entry.note = "Duraklatıldı • Kaldığı yerden devam edilebilir"
                        maybeSaveCheckpoint(entry, force = true)
                        return
                    }

                    if (!entry.cancelled.get()) {
                        entry.status = "converting"
                        entry.note = "MP4 formatına düzenleniyor…"
                        entry.progress = 0.96
                        notifyForegroundState()
                        val muxed = remuxTsPartsToMp4(partFiles, finalMp4, plan.totalDurationSec)
                        if (muxed) {
                            for (pf in partFiles) {
                                try { pf.delete() } catch (_: Exception) {}
                            }
                            entry.file = finalMp4
                        } else {
                            if (partFiles.size > 1) {
                                FileOutputStream(fallbackTs).use { fos ->
                                    val copyBuf = ByteArray(65536)
                                    for (pf in partFiles) {
                                        if (!pf.exists()) continue
                                        pf.inputStream().use { fis ->
                                            while (true) {
                                                val n = fis.read(copyBuf)
                                                if (n <= 0) break
                                                fos.write(copyBuf, 0, n)
                                            }
                                        }
                                        try { pf.delete() } catch (_: Exception) {}
                                    }
                                }
                            }
                            entry.file = fallbackTs
                        }
                    } else {
                        for (pf in partFiles) {
                            try { pf.delete() } catch (_: Exception) {}
                        }
                    }
                }
            } else {
                val mp4File = File(downloadDir, "$id.${extGuess.ifEmpty { "mp4" }}")
                entry.file = mp4File
                var downloaded = false

                // 1. Try TRUE IDM Multi-Part Range download with persistent resume + adaptive step-down on CDN throttle
                val probed = probeDirectFileRange(targetUrl, ref, ck)
                if (probed != null && probed.second && probed.first >= 1_500_000L && conns >= 2) {
                    val (totalSize, _, headerStrategy) = probed
                    val throttleHits = AtomicInteger(0)
                    val initialParts = conns.coerceAtMost(8)
                    downloaded = downloadDirectMultiPartIdm(
                        entry, mp4File, targetUrl, headerStrategy.first, headerStrategy.second,
                        ck, totalSize, initialParts, throttleHits
                    )
                    if (entry.paused.get() && !entry.cancelled.get()) {
                        entry.status = "paused"
                        entry.speedBps = 0.0
                        entry.etaSec = null
                        entry.note = "Duraklatıldı • Kaldığı yerden devam edilebilir"
                        maybeSaveCheckpoint(entry, force = true)
                        return
                    }
                    // Adaptive CDN step-down: if high concurrency was throttled, retry cleanly with 3 connections
                    if (!downloaded && !entry.cancelled.get() && !entry.paused.get() && throttleHits.get() > 0 && initialParts > 3) {
                        try { mp4File.delete() } catch (_: Exception) {}
                        entry.directTotalBytes = 0L
                        entry.directPartCount = 0
                        entry.partProgressBytes = LongArray(0)
                        entry.bytesDownloaded = 0L
                        entry.note = "CDN hız limiti algılandı • 3x bağlantıya uyarlanıyor…"
                        notifyForegroundState()
                        downloaded = downloadDirectMultiPartIdm(
                            entry, mp4File, targetUrl, headerStrategy.first, headerStrategy.second,
                            ck, totalSize, 3, AtomicInteger(0)
                        )
                        if (entry.paused.get() && !entry.cancelled.get()) {
                            entry.status = "paused"
                            entry.speedBps = 0.0
                            entry.etaSec = null
                            entry.note = "Duraklatıldı • Kaldığı yerden devam edilebilir"
                            maybeSaveCheckpoint(entry, force = true)
                            return
                        }
                    }
                    if (!downloaded && !entry.cancelled.get() && !entry.paused.get()) {
                        try { mp4File.delete() } catch (_: Exception) {}
                        entry.directTotalBytes = 0L
                        entry.directPartCount = 0
                        entry.partProgressBytes = LongArray(0)
                        entry.bytesDownloaded = 0L
                    }
                }

                // 2. Fallback: Resilient single-stream download with persistent Range resume & length verification
                if (!downloaded && !entry.cancelled.get() && !entry.paused.get()) {
                    entry.connections = 1
                    entry.totalSegments = 1
                    entry.chunkProgress = DoubleArray(1) { 0.0 }
                    entry.note = "Doğrudan yüksek hızlı akış"

                    val mp4Strategies = listOf(
                        Pair(ref, true),
                        Pair(ref, false),
                        Pair("", false)
                    )
                    var lastMp4Err: Exception? = null
                    for ((stratIdx, pair) in mp4Strategies.withIndex()) {
                        val (useRef, includeOrigin) = pair
                        if (entry.cancelled.get() || entry.paused.get()) break
                        val canResumeSingle = stratIdx == 0 && entry.directPartCount <= 1 && mp4File.exists() && mp4File.length() > 0L
                        var writtenTotal = if (canResumeSingle) mp4File.length() else 0L
                        if (!canResumeSingle) {
                            try { mp4File.delete() } catch (_: Exception) {}
                        }
                        entry.bytesDownloaded = writtenTotal
                        var knownTotal: Long? = entry.totalBytes?.takeIf { it > 0L }

                        for (resumeAttempt in 0 until 8) {
                            if (entry.cancelled.get() || entry.paused.get()) break
                            var attemptErr: Exception? = null
                            val rangeHdr = if (writtenTotal > 0L) "bytes=$writtenTotal-" else null
                            try {
                                streamClient.newCall(buildUpstreamRequest(targetUrl, useRef, rangeHdr, includeOrigin, ck)).execute().use { resp ->
                                    val ct = (resp.header("Content-Type") ?: "").lowercase()
                                    if (ct.contains("text/html") || ct.contains("application/xhtml")) {
                                        attemptErr = RuntimeException("Sunucu video yerine web sayfası döndürdü (farklı kaynak seçin)")
                                        return@use
                                    }
                                    if (writtenTotal > 0L) {
                                        if (resp.code == 206) {
                                            val cr = resp.header("Content-Range") ?: ""
                                            if (cr.isNotBlank() && !cr.startsWith("bytes $writtenTotal-", ignoreCase = true)) {
                                                attemptErr = RuntimeException("Sunucu devam etme aralığını reddetti ($cr)")
                                                return@use
                                            }
                                        } else if (resp.isSuccessful) {
                                            writtenTotal = 0L
                                            entry.bytesDownloaded = 0L
                                        } else {
                                            attemptErr = RuntimeException("HTTP ${resp.code}")
                                            return@use
                                        }
                                    } else if (!resp.isSuccessful) {
                                        attemptErr = RuntimeException("HTTP ${resp.code}")
                                        return@use
                                    }

                                    if (knownTotal == null) {
                                        val crTotal = Regex("""/(\d+)$""").find(resp.header("Content-Range") ?: "")
                                            ?.groupValues?.get(1)?.toLongOrNull()
                                        val cl = resp.header("Content-Length")?.toLongOrNull()
                                        knownTotal = crTotal ?: if (writtenTotal == 0L) cl else null
                                        if (knownTotal != null && knownTotal!! > 0L) {
                                            entry.totalBytes = knownTotal
                                        }
                                    }

                                    val input = resp.body?.byteStream() ?: throw RuntimeException("Boş yanıt")
                                    FileOutputStream(mp4File, writtenTotal > 0L).use { fos ->
                                        val buf = ByteArray(65536)
                                        while (!entry.cancelled.get() && !entry.paused.get()) {
                                            val n = input.read(buf)
                                            if (n <= 0) break
                                            fos.write(buf, 0, n)
                                            writtenTotal += n
                                            entry.bytesDownloaded = writtenTotal
                                            val t = knownTotal
                                            val pct = if (t != null && t > 0L) {
                                                (writtenTotal.toDouble() / t).coerceAtMost(0.995)
                                            } else 0.5
                                            entry.progress = pct
                                            entry.chunkProgress[0] = pct
                                            updateDownloadSpeed(entry)
                                            maybeSaveCheckpoint(entry)
                                        }
                                    }
                                }
                            } catch (ex: Exception) {
                                attemptErr = ex
                            }
                            if (entry.paused.get()) {
                                entry.status = "paused"
                                entry.speedBps = 0.0
                                entry.etaSec = null
                                entry.note = "Duraklatıldı • Kaldığı yerden devam edilebilir"
                                maybeSaveCheckpoint(entry, force = true)
                                return
                            }
                            if (attemptErr != null) lastMp4Err = attemptErr

                            val t = knownTotal
                            if (t != null && t > 0L) {
                                if (writtenTotal >= t) {
                                    downloaded = true
                                    break
                                }
                                lastMp4Err = attemptErr ?: RuntimeException("Bağlantı erken kesildi (${writtenTotal / (1024 * 1024)} / ${t / (1024 * 1024)} MB)")
                                try { Thread.sleep((resumeAttempt + 1) * 600L) } catch (_: InterruptedException) { break }
                            } else if (writtenTotal > 0L && attemptErr == null) {
                                downloaded = true
                                break
                            } else {
                                break
                            }
                        }
                        if (downloaded) break
                    }
                    if (!downloaded && !entry.cancelled.get() && !entry.paused.get()) {
                        throw lastMp4Err ?: RuntimeException("Doğrudan video indirilemedi")
                    }
                }
            }

            if (entry.paused.get() && !entry.cancelled.get()) {
                entry.status = "paused"
                entry.speedBps = 0.0
                entry.etaSec = null
                entry.note = "Duraklatıldı • Kaldığı yerden devam edilebilir"
                maybeSaveCheckpoint(entry, force = true)
                return
            }

            if (entry.cancelled.get()) {
                entry.status = "cancelled"
                cleanupTempDownloadFiles(id)
                try { entry.file.delete() } catch (_: Exception) {}
                saveDownloadsIndex()
                notifyForegroundState()
            } else {
                entry.totalBytes = entry.file.length()
                entry.progress = 1.0
                entry.chunkProgress = DoubleArray(entry.connections.coerceAtLeast(1)) { 1.0 }
                entry.speedBps = 0.0
                entry.etaSec = 0L

                if (subRequests.isEmpty() && hlsDiscoveredSubs.isNotEmpty()) {
                    val trSubs = hlsDiscoveredSubs.filter {
                        Regex("tr|türk|turk", RegexOption.IGNORE_CASE).containsMatchIn("${it.language} ${it.name}")
                    }
                    val picked = if (trSubs.isNotEmpty()) trSubs else hlsDiscoveredSubs.take(1)
                    for (hs in picked.take(2)) {
                        subRequests.add(Triple(hs.url, hs.name, hs.language))
                    }
                }

                val downloadedSrtFiles = ArrayList<Pair<File, String>>()
                for ((sIdx, subReq) in subRequests.take(3).withIndex()) {
                    try {
                        val vttText = fetchSubtitleAsVtt(subReq.first, ref, ck)
                        if (vttText.length < 12) continue
                        val vttFile = File(downloadDir, "$id-sub-$sIdx.vtt")
                        vttFile.writeText(vttText, StandardCharsets.UTF_8)
                        synchronized(entry.subtitles) {
                            entry.subtitles.add(SavedSubtitle(vttFile.absolutePath, subReq.second, subReq.third))
                        }
                        val srtText = vttToSrt(vttText)
                        if (srtText.isNotBlank()) {
                            val srtFile = File(downloadDir, "$id-sub-$sIdx.srt")
                            srtFile.writeText(srtText, StandardCharsets.UTF_8)
                            val srtName = if (sIdx == 0) {
                                sanitizeFilename(entry.title, "srt")
                            } else {
                                sanitizeFilename("${entry.title}.${subReq.third}-${sIdx + 1}", "srt")
                            }
                            downloadedSrtFiles.add(srtFile to srtName)
                        }
                    } catch (_: Exception) {
                    }
                }

                if (entry.saveToDevice && onAutoSaveDownload != null) {
                    val ext = entry.file.extension.ifEmpty { "mp4" }
                    val mime = if (ext.equals("ts", true)) "video/mp2t" else "video/mp4"
                    val finalFilename = sanitizeFilename(entry.title, ext)
                    val saved = onAutoSaveDownload.invoke(entry.file, finalFilename, mime)
                    if (!saved.isNullOrBlank()) {
                        entry.savedPath = saved
                        entry.note = if (downloadedSrtFiles.isNotEmpty()) {
                            "Kaydedildi (+altyazı): $saved"
                        } else {
                            "Kaydedildi: $saved"
                        }
                    }

                    for ((srtFile, srtName) in downloadedSrtFiles) {
                        try {
                            onAutoSaveDownload.invoke(srtFile, srtName, "application/x-subrip")
                        } catch (_: Exception) {
                        }
                    }
                }
                entry.status = "completed"
                cleanupTempDownloadFiles(id, keepFile = entry.file)
                saveDownloadsIndex()
                notifyForegroundState()
                onDownloadCompleted?.invoke(entry.title, entry.savedPath)
            }
        } catch (e: Exception) {
            if (entry.cancelled.get()) {
                entry.status = "cancelled"
                cleanupTempDownloadFiles(id)
                try { entry.file.delete() } catch (_: Exception) {}
            } else if (entry.paused.get()) {
                entry.status = "paused"
                entry.speedBps = 0.0
                entry.etaSec = null
                entry.note = "Duraklatıldı • Kaldığı yerden devam edilebilir"
            } else {
                val rootCause = (e as? java.util.concurrent.ExecutionException)?.cause ?: e
                entry.status = "failed"
                entry.speedBps = 0.0
                entry.etaSec = null
                entry.error = rootCause.message?.takeIf { it.isNotBlank() } ?: "İndirme başarısız"
            }
            saveDownloadsIndex()
            notifyForegroundState()
        }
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

            // Collect requested separate audio tracks (optional, from HLS #EXT-X-MEDIA:TYPE=AUDIO)
            val audioRequests = ArrayList<Triple<String, String, String>>()
            val audioArrReq = choice?.optJSONArray("audio")
            if (audioArrReq != null) {
                for (ai in 0 until audioArrReq.length()) {
                    val aObj = audioArrReq.optJSONObject(ai) ?: continue
                    val aUrl = aObj.optString("url", "").trim()
                    if (aUrl.isNotBlank()) {
                        audioRequests.add(
                            Triple(
                                aUrl,
                                aObj.optString("name", "Ses").ifBlank { "Ses" },
                                aObj.optString("language", "").trim()
                            )
                        )
                    }
                }
            }

            // Collect requested subtitles (optional)
            val subRequests = ArrayList<Triple<String, String, String>>()
            val subsArr = choice?.optJSONArray("subtitles")
            if (subsArr != null) {
                for (si in 0 until subsArr.length()) {
                    val sObj = subsArr.optJSONObject(si) ?: continue
                    val sUrl = sObj.optString("url", "").trim()
                    if (sUrl.isNotBlank()) {
                        subRequests.add(
                            Triple(
                                sUrl,
                                sObj.optString("name", "Altyazı").ifBlank { "Altyazı" },
                                sObj.optString("language", "tr").ifBlank { "tr" }
                            )
                        )
                    }
                }
            }
            val topSub = body.optString("subtitleUrl", "").trim()
            if (subRequests.isEmpty() && topSub.isNotBlank()) {
                subRequests.add(Triple(topSub, "Türkçe Altyazı", "tr"))
            }

            val id = body.optString("id", "").ifBlank { "dl-${System.currentTimeMillis()}" }
            val title = body.optString("title", "Video").ifBlank { "Video" }
            val saveToDevice = choice?.optBoolean("saveToDevice", body.optBoolean("saveToDevice", true))
                ?: body.optBoolean("saveToDevice", true)
            val initialHlsGuess = looksLikeHlsUrl(targetUrl)
            val extGuess = if (initialHlsGuess) "mp4" else Regex("""\.([a-z0-9]{2,5})(?:[?#]|$)""", RegexOption.IGNORE_CASE)
                .find(targetUrl)?.groupValues?.get(1)?.lowercase() ?: "mp4"
            val initialFile = File(downloadDir, "$id.$extGuess")
            val conns = (choice?.optInt("connections", 0)?.takeIf { it > 0 } ?: body.optInt("connections", 8)).coerceIn(2, 12)
            val quality = choice?.optString("quality", "")?.takeIf { it.isNotBlank() }

            val entry = DownloadEntry(
                id = id,
                title = title,
                file = initialFile,
                deleteAfterWatch = body.optBoolean("deleteAfterWatch", false),
                saveToDevice = saveToDevice,
                quality = quality,
                connections = conns,
                targetUrl = targetUrl,
                referer = ref,
                cookie = ck,
                bodyUrl = bodyUrl,
                bodyRef = bodyRef,
                requestedConnections = conns,
                audioRequests = audioRequests,
                subRequests = subRequests,
                status = "queued",
                chunkProgress = DoubleArray(conns) { 0.0 },
                note = "Sırada bekliyor…"
            )
            downloadJobs[id] = entry
            enqueueDownload(entry)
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
            synchronized(queueLock) {
                downloadQueue.remove(id)
            }
            entry.paused.set(false)
            entry.cancelled.set(true)
            entry.status = "cancelled"
            cleanupTempDownloadFiles(id)
            try { entry.file.delete() } catch (_: Exception) {}
            saveDownloadsIndex()
            notifyForegroundState()
            pumpDownloadQueue()
            sendJson(out, 200, "true")
        } else {
            sendJson(out, 200, "false")
        }
    }

    private fun handleDownloadPause(req: HttpRequest, out: OutputStream) {
        val id = JSONObject(String(req.body, StandardCharsets.UTF_8)).optString("id", "")
        val entry = downloadJobs[id]
        if (entry != null && (entry.status == "downloading" || entry.status == "queued")) {
            synchronized(queueLock) {
                downloadQueue.remove(id)
            }
            entry.paused.set(true)
            entry.status = "paused"
            entry.speedBps = 0.0
            entry.etaSec = null
            entry.note = "Duraklatıldı • Kaldığı yerden devam edilebilir"
            saveDownloadsIndex()
            notifyForegroundState()
            pumpDownloadQueue()
            sendJson(out, 200, "true")
        } else {
            sendJson(out, 200, "false")
        }
    }

    private fun handleDownloadResume(req: HttpRequest, out: OutputStream) {
        val id = JSONObject(String(req.body, StandardCharsets.UTF_8)).optString("id", "")
        val entry = downloadJobs[id]
        val canResume = entry != null &&
            !entry.cancelled.get() &&
            entry.targetUrl.isNotBlank() &&
            (entry.paused.get() || entry.status == "paused" || entry.status == "failed")
        if (canResume && entry != null) {
            enqueueDownload(entry)
            sendJson(out, 200, "true")
        } else {
            sendJson(out, 200, "false")
        }
    }

    private fun handleDownloadDelete(req: HttpRequest, out: OutputStream) {
        val id = JSONObject(String(req.body, StandardCharsets.UTF_8)).optString("id", "")
        val entry = downloadJobs.remove(id)
        if (entry != null) {
            synchronized(queueLock) {
                downloadQueue.remove(id)
            }
            entry.paused.set(false)
            entry.cancelled.set(true)
            cleanupTempDownloadFiles(id)
            entry.file.delete()
            synchronized(entry.subtitles) {
                for (sub in entry.subtitles) {
                    try { File(sub.path).delete() } catch (_: Exception) {}
                }
            }
            saveDownloadsIndex()
            notifyForegroundState()
            pumpDownloadQueue()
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
        val subsArr = JSONArray()
        synchronized(entry.subtitles) {
            for ((idx, sub) in entry.subtitles.withIndex()) {
                if (!File(sub.path).exists()) continue
                subsArr.put(
                    JSONObject()
                        .put("url", "/api/ozgur/downloads/sub/${URLEncoder.encode(id, "UTF-8")}/$idx")
                        .put("label", sub.label)
                        .put("language", sub.language)
                )
            }
        }
        val res = JSONObject()
            .put("videoUrl", "/api/ozgur/downloads/file/${URLEncoder.encode(id, "UTF-8")}")
            .put("subtitles", subsArr)
        sendJson(out, 200, res.toString())
    }

    private fun handleServeDownloadSubtitle(out: OutputStream, id: String, idx: Int) {
        val entry = downloadJobs[id]
        val sub = entry?.let {
            synchronized(it.subtitles) { it.subtitles.getOrNull(idx) }
        }
        val subFile = sub?.let { File(it.path) }
        if (subFile == null || !subFile.exists()) {
            sendText(out, 404, "Altyazı bulunamadı")
            return
        }
        val bytes = subFile.readBytes()
        sendResponse(out, 200, "text/vtt; charset=utf-8", bytes)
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
