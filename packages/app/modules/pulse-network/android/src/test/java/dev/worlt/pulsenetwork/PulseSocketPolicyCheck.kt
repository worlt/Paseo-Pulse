package dev.worlt.pulsenetwork

import java.io.IOException
import okhttp3.OkHttpClient
import okhttp3.Protocol
import okhttp3.Request
import okhttp3.Response
import okhttp3.ResponseBody.Companion.toResponseBody

// Standalone JVM check. A terminal application interceptor answers every accepted
// request before DNS, proxy selection or socket creation. No Android runtime needed.
fun main() {
  var attempts = 0
  val builder = OkHttpClient.Builder()
  protectSocket(builder) { "wifi" }
  builder.addInterceptor { chain ->
    attempts++
    check(chain.request().header("X-Pulse-Network") == null)
    Response.Builder().request(chain.request()).protocol(Protocol.HTTP_1_1)
      .code(302).message("Redirect").header("Location", "http://outside.invalid/ws")
      .body("".toResponseBody()).build()
  }
  val client = builder.build()
  check(!client.followRedirects && !client.followSslRedirects)
  fun request(url: String, proof: String? = null) {
    val request = Request.Builder().url(url)
    if (proof != null) request.header("X-Pulse-Network", proof)
    client.newCall(request.build()).execute().use { check(it.code == 302) }
  }
  val url = "http://10.1.2.3:6767/ws"
  val valid = "wifi 10.1.2.3:6767"
  request(url, valid)
  request("https://relay.invalid/ws")
  for ((destination, proof) in listOf(url to null, url to "other 10.1.2.3:6767",
      url to "wifi 10.1.2.4:6767", url to "wifi 10.1.2.3:6768", "$url/other" to valid)) {
    check(runCatching { request(destination, proof) }.exceptionOrNull() is IOException)
  }
  check(attempts == 2)
}
