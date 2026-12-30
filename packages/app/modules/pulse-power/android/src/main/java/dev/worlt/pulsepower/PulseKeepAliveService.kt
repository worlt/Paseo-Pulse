package dev.worlt.pulsepower

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.PowerManager

// Always-on mode. The daemon closes a socket that sends nothing for 45s, and a sleeping CPU pauses
// the heartbeat. A foreground service and partial wake lock help keep timers running when the
// screen is off. Doze and vendor policies can still interrupt the network. Started only from a
// visible activity, stopped with the task, never restarted by the system.
class PulseKeepAliveService : Service() {
  private val handler = Handler(Looper.getMainLooper())
  private var wakeLock: PowerManager.WakeLock? = null
  private val renew = object : Runnable {
    override fun run() {
      hold()
      runCatching { onRenew?.invoke() }
      handler.postDelayed(this, RENEW_MS)
    }
  }

  override fun onBind(intent: Intent?) = null

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    if (intent == null || intent.action == ACTION_STOP) {
      if (intent != null) runCatching { onUserStop?.invoke() }
      shutdown()
      return START_NOT_STICKY
    }
    try {
      val note = notification(
        intent.getStringExtra("title").orEmpty(),
        intent.getStringExtra("text").orEmpty(),
        intent.getStringExtra("stop").orEmpty(),
      )
      if (Build.VERSION.SDK_INT >= 34) {
        startForeground(ID, note, ServiceInfo.FOREGROUND_SERVICE_TYPE_REMOTE_MESSAGING)
      } else {
        startForeground(ID, note)
      }
    } catch (_: RuntimeException) {
      shutdown()
      return START_NOT_STICKY
    }
    running = true
    handler.removeCallbacks(renew)
    hold()
    handler.postDelayed(renew, RENEW_MS)
    return START_NOT_STICKY
  }

  // A bounded lock renewed by its own timer: if this process stops renewing it, the lock expires.
  private fun hold() {
    val lock = wakeLock ?: getSystemService(PowerManager::class.java)
      .newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "PaseoPulse:keepAlive")
      .apply { setReferenceCounted(false) }
      .also { wakeLock = it }
    lock.acquire(LOCK_MS)
  }

  private fun notification(title: String, text: String, stopLabel: String): Notification {
    val builder = if (Build.VERSION.SDK_INT >= 26) {
      getSystemService(NotificationManager::class.java).createNotificationChannel(
        NotificationChannel(CHANNEL, title, NotificationManager.IMPORTANCE_LOW).apply {
          setShowBadge(false)
        })
      Notification.Builder(this, CHANNEL)
    } else @Suppress("DEPRECATION") Notification.Builder(this)
    if (Build.VERSION.SDK_INT >= 31) builder.setForegroundServiceBehavior(Notification.FOREGROUND_SERVICE_IMMEDIATE)
    val stop = Intent(this, PulseKeepAliveService::class.java).setAction(ACTION_STOP)
    val stopIntent = PendingIntent.getService(this, 0, stop, PendingIntent.FLAG_IMMUTABLE)
    val open = packageManager.getLaunchIntentForPackage(packageName)?.let {
      PendingIntent.getActivity(this, 0, it, PendingIntent.FLAG_IMMUTABLE)
    }
    val icon = resources.getIdentifier("notification_icon", "drawable", packageName)
    builder.setSmallIcon(if (icon != 0) icon else android.R.drawable.stat_notify_sync)
      .setContentTitle(title).setContentText(text).setOngoing(true).setOnlyAlertOnce(true)
      .setShowWhen(false).setVisibility(Notification.VISIBILITY_PRIVATE)
      .addAction(Notification.Action.Builder(null, stopLabel, stopIntent).build())
    if (open != null) builder.setContentIntent(open)
    return builder.build()
  }

  private fun shutdown() {
    running = false
    handler.removeCallbacks(renew)
    wakeLock?.let { lock -> if (lock.isHeld) runCatching { lock.release() } }
    wakeLock = null
    runCatching { stopForeground(STOP_FOREGROUND_REMOVE) }
    stopSelf()
  }

  override fun onDestroy() {
    if (running) shutdown()
    super.onDestroy()
  }

  companion object {
    const val CHANNEL = "pulse-keepalive-v1"
    const val ACTION_STOP = "dev.worlt.pulsepower.KEEP_ALIVE_STOP"
    private const val ID = 7143
    private const val LOCK_MS = 10 * 60_000L
    private const val RENEW_MS = 5 * 60_000L
    @Volatile var running = false
      private set
    // Set by PulsePowerModule; called on the main thread when the user taps the stop action.
    @Volatile var onUserStop: (() -> Unit)? = null
    @Volatile var onRenew: (() -> Unit)? = null
  }
}
