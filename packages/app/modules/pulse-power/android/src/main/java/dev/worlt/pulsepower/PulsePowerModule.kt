package dev.worlt.pulsepower

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.net.Uri
import android.os.BatteryManager
import android.os.Build
import android.os.PowerManager
import android.os.SystemClock
import android.os.Handler
import android.os.Looper
import com.facebook.react.bridge.ReactContext
import com.facebook.react.common.LifecycleState
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

internal fun limited(context: Context): Boolean {
  val power = context.getSystemService(PowerManager::class.java)
  val battery = context.getSystemService(BatteryManager::class.java)
  val percent = battery.getIntProperty(BatteryManager.BATTERY_PROPERTY_CAPACITY)
  return power.isPowerSaveMode || (!battery.isCharging && percent in 0..15)
}

class PulsePowerModule : Module() {
  private val updateNotification = PulseUpdateNotification()
  private val main = Handler(Looper.getMainLooper())
  @Volatile private var owned: SyncRequest? = null
  private var observing: Context? = null
  private var screenOffSince: Long? = null
  private var lastLimited: Boolean? = null
  private val deadline = Runnable {
    if (observing != null) runCatching { sendEvent("timerDue", emptyMap<String, Any>()) }
  }
  private val receiver = object : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
      val sync = owned
      if (sync != null && (!sync.allowed() || !sync.window.alive(SystemClock.uptimeMillis()))) sync.finish("ended")
      when (intent.action) {
        Intent.ACTION_SCREEN_OFF -> {
          screenOffSince = SystemClock.elapsedRealtime()
          return
        }
        Intent.ACTION_SCREEN_ON -> {
          val start = screenOffSince
          screenOffSince = null
          if (start == null || SystemClock.elapsedRealtime() - start < 45_000L) return
          sendEvent("resumeCheck", emptyMap<String, Any>())
          return
        }
        PowerManager.ACTION_DEVICE_IDLE_MODE_CHANGED -> {
          if (!context.getSystemService(PowerManager::class.java).isDeviceIdleMode) {
            sendEvent("resumeCheck", emptyMap<String, Any>())
          }
          return
        }
      }
      val value = limited(context)
      if (lastLimited != value) {
        lastLimited = value
        sendEvent("powerChanged", mapOf("limited" to value))
      }
    }
  }

  private fun stop() {
    main.removeCallbacks(deadline)
    main.post { owned?.finish("ended") }
    observing?.unregisterReceiver(receiver)
    observing = null
    screenOffSince = null
    lastLimited = null
  }

  private fun stopKeepAlive() {
    PulseKeepAliveService.onUserStop = null
    PulseKeepAliveService.onRenew = null
    val context = appContext.reactContext ?: return
    if (PulseKeepAliveService.running) {
      runCatching { context.stopService(Intent(context, PulseKeepAliveService::class.java)) }
    }
  }

  override fun definition() = ModuleDefinition {
    Name("PulsePower")
    Events("powerChanged", "resumeCheck", "syncState", "timerDue", "keepAliveStopped", "keepAliveCheck")
    // A single replaceable callback. It never starts a service or wakes a sleeping CPU.
    Function("scheduleCheck") { delay: Double ->
      main.removeCallbacks(deadline)
      delay < 0 || main.postDelayed(deadline, delay.toLong().coerceIn(1L, 900_000L))
    }
    Function("startSync") { token: String, title: String, stopLabel: String ->
      val react = appContext.reactContext as? ReactContext
      if (react == null) false else main.post {
        val request = SyncRequest(react, token, title, stopLabel) { state ->
          if (state != "started" && state != "check" && owned?.token == token) owned = null
          sendEvent("syncState", mapOf("token" to token, "state" to state))
        }
        if (owned == null) owned = request
        request.start()
      }
    }
    Function("syncCurrent") { token: String ->
      val sync = owned
      sync != null && sync.token == token && sync.window.valid(SystemClock.uptimeMillis())
    }
    Function("syncSignal") { token: String, signal: String ->
      main.post {
        val sync = owned?.takeIf { it.token == token } ?: return@post
        val now = SystemClock.uptimeMillis()
        if (!sync.window.alive(now)) return@post sync.finish("ended")
        when (signal) {
          "progress" -> sync.window.progress(now)
          "ack" -> sync.window.acknowledge(now)
          "stop" -> sync.finish("stopped")
        }
      }
    }
    // Idempotent. Android only lets a visible app start a foreground service, so the first start
    // waits for the app to be open; later calls while it runs succeed anywhere.
    Function("startKeepAlive") { title: String, text: String, stopLabel: String ->
      val react = appContext.reactContext as? ReactContext
      when {
        PulseKeepAliveService.running -> true
        react == null || react.lifecycleState != LifecycleState.RESUMED -> false
        else -> {
          PulseKeepAliveService.onUserStop = {
            runCatching { sendEvent("keepAliveStopped", emptyMap<String, Any>()) }
          }
          // Reuse the existing wake-lock renewal, without adding another alarm.
          PulseKeepAliveService.onRenew = {
            if (!limited(react)) sendEvent("keepAliveCheck", emptyMap<String, Any>())
          }
          val intent = Intent(react, PulseKeepAliveService::class.java)
            .putExtra("title", title).putExtra("text", text).putExtra("stop", stopLabel)
          try { react.startService(intent) != null } catch (_: RuntimeException) { false }
        }
      }
    }
    Function("stopKeepAlive") { stopKeepAlive() }
    Function("updateApkNotification") { title: String, message: String, percent: Int, ongoing: Boolean ->
      appContext.reactContext?.let {
        // Notifications can be denied independently of downloading or installing an APK.
        runCatching { updateNotification.update(it, title, message, percent, ongoing) }
      }
      Unit
    }
    // Open an APK downloaded by expo-file-system. The FileProvider URI needs an explicit
    // read grant or Android's package installer cannot access the cached file.
    Function("installApk") { fileUri: String ->
      val context = appContext.reactContext ?: error("PulsePower has no React context")
      val intent = Intent(Intent.ACTION_VIEW).apply {
        setDataAndType(Uri.parse(fileUri), "application/vnd.android.package-archive")
        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_GRANT_READ_URI_PERMISSION)
      }
      context.startActivity(intent)
    }
    OnActivityEntersBackground { main.post { owned?.service?.background() } }
    OnActivityEntersForeground { main.post { owned?.finish("ended") } }
    OnActivityDestroys { main.post { owned?.finish("ended") } }
    Function("limited") { appContext.reactContext?.let { limited(it) } ?: true }
    OnStartObserving {
      val context = appContext.reactContext?.applicationContext
      if (context != null && observing == null) {
        val filter = IntentFilter(Intent.ACTION_BATTERY_CHANGED).apply {
          addAction(PowerManager.ACTION_POWER_SAVE_MODE_CHANGED)
          addAction(PowerManager.ACTION_DEVICE_IDLE_MODE_CHANGED)
          addAction(Intent.ACTION_SCREEN_OFF)
          addAction(Intent.ACTION_SCREEN_ON)
        }
        if (Build.VERSION.SDK_INT >= 33) {
          context.registerReceiver(receiver, filter, Context.RECEIVER_NOT_EXPORTED)
        } else {
          context.registerReceiver(receiver, filter)
        }
        observing = context
      }
    }
    OnStopObserving { stop() }
    OnDestroy {
      stop()
      appContext.reactContext?.let { runCatching { updateNotification.update(it, "", "", -1, false) } }
      // A torn-down JS runtime cannot use the connection this service keeps alive.
      stopKeepAlive()
    }
  }
}
