package expo.modules.webvideobrowser

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.Service
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager

// Keeps the app running while downloads are in progress and shows how far they are.
class DownloadService : Service() {
  private val handler = Handler(Looper.getMainLooper())
  private var wakeLock: PowerManager.WakeLock? = null
  private val update = object : Runnable {
    override fun run() {
      if (Downloads.activeCount() == 0) {
        stopSelf()
        return
      }
      getSystemService(NotificationManager::class.java).notify(ID, notification())
      handler.postDelayed(this, 1000)
    }
  }

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      getSystemService(NotificationManager::class.java)
        .createNotificationChannel(NotificationChannel(CHANNEL, "Downloads", NotificationManager.IMPORTANCE_LOW))
    }
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
      startForeground(ID, notification(), ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC)
    } else {
      startForeground(ID, notification())
    }
    if (wakeLock == null) {
      wakeLock = getSystemService(PowerManager::class.java).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "azure:downloads").apply { acquire(6 * 60 * 60 * 1000L) }
    }
    handler.removeCallbacks(update)
    handler.postDelayed(update, 1000)
    return START_NOT_STICKY
  }

  @Suppress("DEPRECATION")
  private fun notification(): Notification {
    val count = Downloads.activeCount()
    val percent = Downloads.percent()
    val builder = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) Notification.Builder(this, CHANNEL) else Notification.Builder(this)
    return builder
      .setSmallIcon(android.R.drawable.stat_sys_download)
      .setContentTitle(if (count == 1) "Downloading 1 video" else "Downloading $count videos")
      .setProgress(100, percent, percent == 0)
      .setOngoing(true)
      .setOnlyAlertOnce(true)
      .build()
  }

  override fun onTimeout(startId: Int, fgsType: Int) {
    stopSelf()
  }

  override fun onDestroy() {
    handler.removeCallbacks(update)
    wakeLock?.let { if (it.isHeld) it.release() }
    super.onDestroy()
  }

  private companion object {
    const val CHANNEL = "downloads"
    const val ID = 4148
  }
}
