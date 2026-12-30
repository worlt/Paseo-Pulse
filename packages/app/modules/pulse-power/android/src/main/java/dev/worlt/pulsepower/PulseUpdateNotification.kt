package dev.worlt.pulsepower

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.os.Build
import android.os.SystemClock

internal class PulseUpdateNotification {
  private val channel = "pulse-apk-updates-v1"
  private val id = 7144
  private var lastProgressAt = 0L

  fun update(context: Context, title: String, message: String, percent: Int, ongoing: Boolean) {
    val manager = context.getSystemService(NotificationManager::class.java)
    if (title.isEmpty()) {
      manager.cancel(id)
      lastProgressAt = 0
      return
    }
    if (!manager.areNotificationsEnabled()) return
    val now = SystemClock.elapsedRealtime()
    if (ongoing && percent >= 0 && now - lastProgressAt < 1000) return
    lastProgressAt = if (ongoing && percent >= 0) now else 0
    val builder = if (Build.VERSION.SDK_INT >= 26) {
      if (manager.getNotificationChannel(channel) == null) {
        manager.createNotificationChannel(NotificationChannel(channel, title, NotificationManager.IMPORTANCE_LOW).apply {
          setShowBadge(false)
        })
      }
      // The JS runtime may be killed mid-transfer. Do not leave stale progress indefinitely.
      Notification.Builder(context, channel).setTimeoutAfter(if (ongoing) 60_000L else 600_000L)
    } else @Suppress("DEPRECATION") Notification.Builder(context)
    val icon = context.resources.getIdentifier("notification_icon", "drawable", context.packageName)
    builder.setSmallIcon(if (icon != 0) icon else android.R.drawable.stat_sys_download)
      .setContentTitle(title).setContentText(message).setOnlyAlertOnce(true)
      .setVisibility(Notification.VISIBILITY_PRIVATE).setShowWhen(false)
      .setOngoing(ongoing).setAutoCancel(!ongoing)
    if (ongoing) builder.setProgress(100, percent.coerceIn(0, 100), percent < 0)
    context.packageManager.getLaunchIntentForPackage(context.packageName)?.let {
      builder.setContentIntent(PendingIntent.getActivity(context, id, it, PendingIntent.FLAG_IMMUTABLE))
    }
    manager.notify(id, builder.build())
  }
}
