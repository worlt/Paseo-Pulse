package dev.worlt.pulsenetwork

import java.io.IOException
import java.net.Proxy
import java.net.ProxySelector
import java.net.SocketAddress
import java.net.URI
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import okhttp3.OkHttpClient

private const val NETWORK_HEADER = "X-Pulse-Network"

internal fun protectSocket(builder: OkHttpClient.Builder, networkFor: (String) -> String?) {
  builder.followRedirects(false).followSslRedirects(false)
  val system = ProxySelector.getDefault()
  // Only an on-link WS connection must be direct. Preserve system HTTPS proxies.
  builder.proxySelector(object : ProxySelector() {
    override fun select(uri: URI): List<Proxy> =
      if (uri.scheme == "https" && system != null) system.select(uri) else listOf(Proxy.NO_PROXY)

    override fun connectFailed(uri: URI, address: SocketAddress, error: IOException) {
      system?.connectFailed(uri, address, error)
    }
  })
  builder.addInterceptor { chain ->
    val request = chain.request()
    val url = request.url
    if (!url.isHttps) {
      val proof = request.header(NETWORK_HEADER).orEmpty().split(' ', limit = 2)
      val target = proof.getOrNull(1)?.let { "http://$it/ws".toHttpUrlOrNull() }
      if (target != url || url.encodedPath != "/ws" || url.query != null ||
          networkFor(url.host) != proof.first()) {
        throw IOException("Local network approval required. Use TLS.")
      }
    }
    chain.proceed(request.newBuilder().removeHeader(NETWORK_HEADER).build())
  }
}
