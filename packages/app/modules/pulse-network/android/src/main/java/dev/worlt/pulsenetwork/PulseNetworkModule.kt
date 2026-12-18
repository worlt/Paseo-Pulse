package dev.worlt.pulsenetwork

import android.net.ConnectivityManager
import android.net.InetAddresses
import android.net.Network
import android.net.NetworkCapabilities
import android.os.Handler
import android.os.Looper
import com.facebook.react.modules.websocket.WebSocketModule
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

// Numeric addresses only. No DNS resolution and no device or Wi-Fi identifiers.
private fun localRoute(manager: ConnectivityManager, network: Network?, host: String): String? {
  val address = runCatching { InetAddresses.parseNumericAddress(host) }.getOrNull() ?: return null
  if (address.isLoopbackAddress) return "loopback"
  if (network == null || network != manager.activeNetwork) return null
  val caps = manager.getNetworkCapabilities(network) ?: return null
  if (caps.hasTransport(NetworkCapabilities.TRANSPORT_VPN) ||
      !(caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) ||
        caps.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET))) return null
  val links = manager.getLinkProperties(network) ?: return null
  val route = links.routes.filter { it.destination.contains(address) }
    .maxByOrNull { it.destination.prefixLength } ?: return null
  if (route.isDefaultRoute || route.hasGateway()) return null
  return network.networkHandle.toString()
}

class PulseNetworkModule : Module() {
  private var stopWatching: (() -> Unit)? = null

  override fun definition() = ModuleDefinition {
    Name("PulseNetwork")
    Events("networkRestored")
    OnStartObserving {
      val manager = appContext.reactContext?.getSystemService(ConnectivityManager::class.java)
      if (manager != null && stopWatching == null) {
        val handler = Handler(Looper.getMainLooper())
        val restored = Runnable { sendEvent("networkRestored", emptyMap<String, Any>()) }
        fun scheduleRecovery() {
          handler.removeCallbacks(restored)
          handler.postDelayed(restored, 750L)
        }
        val listener = object : ConnectivityManager.NetworkCallback() {
          private var current: Network? = null
          private var blocked = false
          private var validated = false
          override fun onAvailable(network: Network) {
            current = network
            blocked = false
            validated = false
            scheduleRecovery()
          }
          override fun onLost(network: Network) {
            if (current == network) {
              current = null
              handler.removeCallbacks(restored)
            }
          }
          override fun onCapabilitiesChanged(network: Network, caps: NetworkCapabilities) {
            if (current != network) return
            val ready = caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED)
            if (ready && !validated && !blocked) scheduleRecovery()
            validated = ready
          }
          override fun onBlockedStatusChanged(network: Network, isBlocked: Boolean) {
            if (current != network) return
            if (isBlocked) handler.removeCallbacks(restored)
            else if (blocked) scheduleRecovery()
            blocked = isBlocked
          }
        }
        runCatching { manager.registerDefaultNetworkCallback(listener, handler) }.onSuccess {
          stopWatching = {
            runCatching { manager.unregisterNetworkCallback(listener) }
            handler.removeCallbacks(restored)
          }
        }
      }
    }
    OnStopObserving { stopWatching?.invoke(); stopWatching = null }
    OnDestroy { stopWatching?.invoke(); stopWatching = null }

    Function("networkFor") { host: String ->
      val manager = appContext.reactContext?.getSystemService(ConnectivityManager::class.java)
      manager?.let { localRoute(it, it.activeNetwork, host) }
    }

    Function("prepare") {
      val manager = appContext.reactContext?.getSystemService(ConnectivityManager::class.java)
      if (manager == null) false else {
        // RN builds a fresh OkHttp client for each WebSocket. Disable follow-ups
        // before the upgrade, including WSS to WS and same-scheme redirects.
        WebSocketModule.setCustomClientBuilder { builder ->
          val network = manager.activeNetwork
          if (network != null) builder.socketFactory(network.socketFactory)
          protectSocket(builder) { host ->
            runCatching { localRoute(manager, network, host) }.getOrNull()
          }
        }
        true
      }
    }
  }
}
