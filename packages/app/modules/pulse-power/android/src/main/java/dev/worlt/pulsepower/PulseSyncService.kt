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
import android.os.SystemClock
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.ReactContext
import com.facebook.react.common.LifecycleState
import com.facebook.react.jstasks.HeadlessJsTaskConfig
import com.facebook.react.jstasks.HeadlessJsTaskContext
import com.facebook.react.jstasks.HeadlessJsTaskEventListener

// Ownership, service callbacks and RN task lifecycle are serialized on the main thread.
internal class SyncRequest(
  val react: ReactContext, val token: String, val title: String, val stopLabel: String,
  val event: (String) -> Unit,
) {
  // Match Handler's uptime clock. Deep sleep pauses this short, bounded sync window.
  val window = SyncWindow(SystemClock.uptimeMillis())
  private val main = Handler(Looper.getMainLooper())
  private val startupTimeout = Runnable { if (service == null) finish("failed") }
  var service: PulseSyncService? = null
    set(value) {
      main.removeCallbacks(startupTimeout)
      field = value
    }
  fun finish(reason: String) {
    if (!owner.release(this)) return
    window.close()
    val previous = service
    service = null
    previous?.shutdown()
    runCatching { event(reason) }
  }

  fun allowed() = runCatching {
    react.hasActiveReactInstance() && !limited(react) &&
    react.getSystemService(NotificationManager::class.java).let { manager ->
      manager.areNotificationsEnabled() && (Build.VERSION.SDK_INT < 26 ||
        (manager.getNotificationChannel(CHANNEL)?.importance != NotificationManager.IMPORTANCE_NONE &&
          (manager.getNotificationChannel("pulse-tasks-v1")?.importance ?: 0) > NotificationManager.IMPORTANCE_NONE))
    }
  }.getOrDefault(false)

  fun start() {
    if (!allowed() || react.lifecycleState != LifecycleState.RESUMED || !owner.claim(this, token)) {
      window.close()
      runCatching { event("failed") }
      return
    }
    val intent = Intent(react, PulseSyncService::class.java).putExtra("token", token)
    try {
      // Visible activity only. A cancelled request may never need promotion.
      if (react.startService(intent) == null || !main.postDelayed(startupTimeout, 4_000)) finish("failed")
    } catch (_: RuntimeException) { finish("failed") }
  }

  companion object {
    const val CHANNEL = "pulse-sync-v1"
    val owner = SyncOwner<SyncRequest>()
  }
}

class PulseSyncService : Service(), HeadlessJsTaskEventListener {
  private val handler = Handler(Looper.getMainLooper())
  private var request: SyncRequest? = null
  private var tasks: HeadlessJsTaskContext? = null
  private var taskId: Int? = null
  private var latestStartId = 0
  private val timer = Runnable {
    try { tick() } catch (_: RuntimeException) { request?.finish("failed") }
  }

  override fun onBind(intent: Intent?) = null

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    latestStartId = startId
    val owner = SyncRequest.owner.resolve(intent?.getStringExtra("token"))
    if (owner == null || intent == null) {
      if (request == null) stopSelf(startId)
      return START_NOT_STICKY
    }
    if (intent.action == "stop") {
      if (request == null) stopSelf(startId)
      owner.finish("stopped")
    } else if (request == null) {
      request = owner
      owner.service = this
      try {
        if (!owner.allowed() || !owner.window.alive(SystemClock.uptimeMillis())) {
          owner.finish("failed")
          return START_NOT_STICKY
        }
        val note = notification(owner)
        if (Build.VERSION.SDK_INT >= 29) startForeground(7142, note, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC)
        else startForeground(7142, note)
        if (!owner.allowed()) owner.finish("failed") else {
          owner.event("started")
          background()
          tick()
        }
      } catch (_: RuntimeException) { owner.finish("failed") }
    }
    return START_NOT_STICKY
  }

  private fun notification(owner: SyncRequest): Notification {
    val stop = Intent(this, PulseSyncService::class.java).setAction("stop")
      .putExtra("token", owner.token).setData(android.net.Uri.fromParts("pulse-sync", owner.token, null))
    val action = PendingIntent.getService(this, 0, stop, PendingIntent.FLAG_IMMUTABLE)
    val builder = if (Build.VERSION.SDK_INT >= 26) {
      getSystemService(NotificationManager::class.java).createNotificationChannel(
        NotificationChannel(SyncRequest.CHANNEL, owner.title, NotificationManager.IMPORTANCE_LOW))
      Notification.Builder(this, SyncRequest.CHANNEL)
    } else @Suppress("DEPRECATION") Notification.Builder(this)
    if (Build.VERSION.SDK_INT >= 31) builder.setForegroundServiceBehavior(Notification.FOREGROUND_SERVICE_IMMEDIATE)
    val icon = resources.getIdentifier("notification_icon", "drawable", packageName)
    return builder.setSmallIcon(if (icon != 0) icon else android.R.drawable.stat_notify_sync)
      .setContentTitle(owner.title).setOngoing(true).setOnlyAlertOnce(true)
      .setVisibility(Notification.VISIBILITY_PRIVATE)
      .addAction(Notification.Action.Builder(null, owner.stopLabel, action).build()).build()
  }

  private fun tick() {
    val owner = request ?: return
    val now = SystemClock.uptimeMillis()
    if (!owner.window.alive(now) || !owner.allowed()) return owner.finish("ended")
    if (owner.window.check(now)) owner.event("check")
    handler.removeCallbacks(timer)
    handler.postDelayed(timer, owner.window.delay(now))
  }

  fun background() {
    val owner = request ?: return
    if (taskId != null || owner.react.lifecycleState == LifecycleState.RESUMED) return
    if (!owner.allowed() || !owner.window.alive(SystemClock.uptimeMillis())) return owner.finish("ended")
    try {
      // Use the existing context directly. HeadlessJsTaskService would acquire a wake lock.
      val context = HeadlessJsTaskContext.getInstance(owner.react)
      tasks = context
      context.addTaskEventListener(this)
      val data = Arguments.createMap().apply { putString("token", owner.token) }
      taskId = context.startTask(HeadlessJsTaskConfig("PulseSync", data, SyncWindow.MAX_MS + 2_000, false))
    } catch (_: RuntimeException) { owner.finish("failed") }
  }

  override fun onHeadlessJsTaskStart(taskId: Int) = Unit
  override fun onHeadlessJsTaskFinish(taskId: Int) {
    if (this.taskId == taskId) request?.finish("ended")
  }

  internal fun shutdown() {
    handler.removeCallbacks(timer)
    request = null
    val context = tasks
    tasks = null
    val id = taskId
    taskId = null
    // A torn-down RN context must not prevent Android cleanup or the terminal event.
    runCatching { context?.removeTaskEventListener(this) }
    if (id != null) runCatching { context?.finishTask(id) }
    runCatching { stopForeground(STOP_FOREGROUND_REMOVE) }
    stopSelf(latestStartId)
  }

  override fun onTimeout(startId: Int, fgsType: Int) {
    request?.finish("ended") ?: stopSelf(startId)
  }
  override fun onDestroy() {
    request?.finish("ended")
    super.onDestroy()
  }
}
