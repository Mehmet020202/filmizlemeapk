package com.ozgurceizle.app

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.net.wifi.WifiManager
import android.os.Build
import android.os.IBinder
import android.os.PowerManager
import java.io.File

/**
 * Keeps downloads alive in the background even when the user switches apps,
 * locks the screen, or closes MainActivity. Holds the app-wide LocalServer
 * singleton, partial WakeLock, WifiLock, and live progress notification.
 */
class DownloadForegroundService : Service() {

    companion object {
        private const val CHANNEL_ID = "ozgurceizle_downloads"
        private const val NOTIF_ID = 4101
        private const val COMPLETE_NOTIF_BASE = 4200
        private const val ACTION_UPDATE = "com.ozgurceizle.app.DL_UPDATE"
        private const val ACTION_STOP = "com.ozgurceizle.app.DL_STOP"

        @Volatile
        private var sharedServer: LocalServer? = null

        @Volatile
        private var autoSaveCallback: ((File, String, String) -> String?)? = null

        @Volatile
        private var lastNotifUpdateMs: Long = 0L

        @Volatile
        private var completeSeq: Int = 0

        @Synchronized
        fun getOrCreateServer(
            appContext: Context,
            onAutoSave: (File, String, String) -> String?
        ): LocalServer {
            autoSaveCallback = onAutoSave
            val existing = sharedServer
            if (existing != null && existing.port > 0) {
                return existing
            }
            val server = LocalServer(
                context = appContext.applicationContext,
                onAutoSaveDownload = { file, filename, mime ->
                    autoSaveCallback?.invoke(file, filename, mime)
                },
                onDownloadProgress = { activeCount, pausedCount, summaryTitle, percent, speedText ->
                    notifyProgress(appContext.applicationContext, activeCount, pausedCount, summaryTitle, percent, speedText)
                },
                onDownloadCompleted = { title, savedPath ->
                    notifyCompleted(appContext.applicationContext, title, savedPath)
                }
            )
            server.start()
            sharedServer = server
            return server
        }

        fun getExistingServer(): LocalServer? = sharedServer

        private fun ensureChannel(ctx: Context) {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                val nm = ctx.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return
                if (nm.getNotificationChannel(CHANNEL_ID) == null) {
                    val ch = NotificationChannel(
                        CHANNEL_ID,
                        "İndirmeler",
                        NotificationManager.IMPORTANCE_LOW
                    ).apply {
                        description = "Arka plan video indirme ilerlemesi"
                        setShowBadge(false)
                    }
                    nm.createNotificationChannel(ch)
                }
            }
        }

        fun notifyProgress(
            ctx: Context,
            activeCount: Int,
            pausedCount: Int,
            title: String,
            percent: Int,
            speedText: String
        ) {
            if (activeCount <= 0 && pausedCount <= 0) {
                try {
                    val stopIntent = Intent(ctx, DownloadForegroundService::class.java).apply {
                        action = ACTION_STOP
                    }
                    ctx.startService(stopIntent)
                } catch (_: Exception) {
                }
                return
            }

            val now = System.currentTimeMillis()
            // Throttle frequent progress updates to ~1.2s so Android doesn't rate-limit notifications
            if (percent in 1..99 && now - lastNotifUpdateMs < 1200L) return
            lastNotifUpdateMs = now

            try {
                val intent = Intent(ctx, DownloadForegroundService::class.java).apply {
                    action = ACTION_UPDATE
                    putExtra("activeCount", activeCount)
                    putExtra("pausedCount", pausedCount)
                    putExtra("title", title)
                    putExtra("percent", percent)
                    putExtra("speedText", speedText)
                }
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    ctx.startForegroundService(intent)
                } else {
                    ctx.startService(intent)
                }
            } catch (_: Exception) {
            }
        }

        fun notifyCompleted(ctx: Context, title: String, savedPath: String?) {
            try {
                ensureChannel(ctx)
                val nm = ctx.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return
                val openIntent = Intent(ctx, MainActivity::class.java).apply {
                    flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
                }
                val piFlags = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                    PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
                } else {
                    PendingIntent.FLAG_UPDATE_CURRENT
                }
                val pi = PendingIntent.getActivity(ctx, 1, openIntent, piFlags)
                val builder = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    Notification.Builder(ctx, CHANNEL_ID)
                } else {
                    @Suppress("DEPRECATION")
                    Notification.Builder(ctx)
                }
                val notif = builder
                    .setSmallIcon(android.R.drawable.stat_sys_download_done)
                    .setContentTitle("İndirme tamamlandı")
                    .setContentText(if (!savedPath.isNullOrBlank()) "$title • $savedPath" else title)
                    .setAutoCancel(true)
                    .setContentIntent(pi)
                    .build()
                completeSeq = (completeSeq + 1) % 50
                nm.notify(COMPLETE_NOTIF_BASE + completeSeq, notif)
            } catch (_: Exception) {
            }
        }
    }

    private var wakeLock: PowerManager.WakeLock? = null
    private var wifiLock: WifiManager.WifiLock? = null

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val action = intent?.action ?: ACTION_UPDATE
        if (action == ACTION_STOP) {
            releaseLocks()
            try {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
                    stopForeground(STOP_FOREGROUND_REMOVE)
                } else {
                    @Suppress("DEPRECATION")
                    stopForeground(true)
                }
            } catch (_: Exception) {
            }
            stopSelf()
            return START_NOT_STICKY
        }

        ensureChannel(this)
        acquireLocks()

        val activeCount = intent?.getIntExtra("activeCount", 1) ?: 1
        val pausedCount = intent?.getIntExtra("pausedCount", 0) ?: 0
        val title = intent?.getStringExtra("title")?.takeIf { it.isNotBlank() } ?: "Video indiriliyor"
        val percent = (intent?.getIntExtra("percent", 0) ?: 0).coerceIn(0, 100)
        val speedText = intent?.getStringExtra("speedText") ?: ""

        val notif = buildProgressNotification(activeCount, pausedCount, title, percent, speedText)
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                startForeground(NOTIF_ID, notif, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC)
            } else {
                startForeground(NOTIF_ID, notif)
            }
        } catch (_: Exception) {
            try {
                startForeground(NOTIF_ID, notif)
            } catch (_: Exception) {
            }
        }

        return START_STICKY
    }

    override fun onTaskRemoved(rootIntent: Intent?) {
        // Keep running if downloads are still active or paused!
        val server = sharedServer
        if (server == null || !server.hasActiveOrPausedDownloads()) {
            releaseLocks()
            stopSelf()
        }
        super.onTaskRemoved(rootIntent)
    }

    override fun onDestroy() {
        releaseLocks()
        super.onDestroy()
    }

    private fun acquireLocks() {
        try {
            if (wakeLock == null) {
                val pm = getSystemService(Context.POWER_SERVICE) as? PowerManager
                wakeLock = pm?.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "OzgurceIzle:DownloadWakeLock")?.apply {
                    setReferenceCounted(false)
                }
            }
            if (wakeLock?.isHeld == false) {
                wakeLock?.acquire(4 * 60 * 60 * 1000L) // up to 4 hours safety cap
            }
        } catch (_: Exception) {
        }
        try {
            if (wifiLock == null) {
                val wm = applicationContext.getSystemService(Context.WIFI_SERVICE) as? WifiManager
                val mode = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    WifiManager.WIFI_MODE_FULL_LOW_LATENCY
                } else {
                    @Suppress("DEPRECATION")
                    WifiManager.WIFI_MODE_FULL_HIGH_PERF
                }
                wifiLock = wm?.createWifiLock(mode, "OzgurceIzle:DownloadWifiLock")?.apply {
                    setReferenceCounted(false)
                }
            }
            if (wifiLock?.isHeld == false) {
                wifiLock?.acquire()
            }
        } catch (_: Exception) {
        }
    }

    private fun releaseLocks() {
        try {
            if (wakeLock?.isHeld == true) wakeLock?.release()
        } catch (_: Exception) {
        }
        try {
            if (wifiLock?.isHeld == true) wifiLock?.release()
        } catch (_: Exception) {
        }
    }

    private fun buildProgressNotification(
        activeCount: Int,
        pausedCount: Int,
        title: String,
        percent: Int,
        speedText: String
    ): Notification {
        val openIntent = Intent(this, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
        }
        val piFlags = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        } else {
            PendingIntent.FLAG_UPDATE_CURRENT
        }
        val pi = PendingIntent.getActivity(this, 0, openIntent, piFlags)

        val builder = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            Notification.Builder(this, CHANNEL_ID)
        } else {
            @Suppress("DEPRECATION")
            Notification.Builder(this)
        }

        val headerText = when {
            activeCount > 1 -> "$activeCount video indiriliyor • %$percent"
            activeCount == 1 -> "İndiriliyor • %$percent"
            pausedCount > 0 -> "İndirme duraklatıldı ($pausedCount)"
            else -> "İndirme hazırlanıyor"
        }
        val subText = listOf(title, speedText).filter { it.isNotBlank() }.joinToString(" • ")

        return builder
            .setSmallIcon(android.R.drawable.stat_sys_download)
            .setContentTitle(headerText)
            .setContentText(subText)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setProgress(100, percent, activeCount > 0 && percent == 0)
            .setContentIntent(pi)
            .build()
    }
}
