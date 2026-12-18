package dev.worlt.pulsepower

// Only the main thread changes ownership. Stale service commands and delayed
// startup failures must never release a newer request.
internal class SyncOwner<T : Any> {
  private var active: T? = null
  private var token: String? = null

  fun claim(request: T, id: String): Boolean {
    if (active != null) return false
    active = request
    token = id
    return true
  }

  fun resolve(id: String?) = active?.takeIf { token == id }
  fun occupied() = active != null

  fun release(request: T): Boolean {
    if (request !== active) return false
    active = null
    token = null
    return true
  }
}

// Use uptime because Handler delays use the same clock. Deep sleep pauses this
// bounded foreground sync window, but does not guarantee network access in Doze.
internal class SyncWindow(start: Long) {
  private val end = start + MAX_MS
  private var idle = start + IDLE_MS
  private var nextCheck = start + CHECK_MS
  private var pending: Long? = null
  private var closed = false

  @Synchronized fun progress(now: Long) {
    if (alive(now)) idle = now + IDLE_MS
  }

  @Synchronized fun valid(now: Long) = !closed && now < minOf(end, idle, pending ?: Long.MAX_VALUE)

  @Synchronized fun alive(now: Long): Boolean {
    if (!valid(now)) close()
    return !closed
  }

  fun delay(now: Long) = (minOf(end, idle, pending ?: nextCheck) - now).coerceAtLeast(0)

  @Synchronized fun check(now: Long): Boolean {
    if (!alive(now) || pending != null || now < nextCheck) return false
    pending = now + ACK_MS
    return true
  }

  @Synchronized fun acknowledge(now: Long) {
    if (!alive(now) || pending == null) return
    pending = null
    nextCheck = now + CHECK_MS
  }

  @Synchronized fun close() { closed = true }

  companion object {
    const val MAX_MS = 120_000L
    const val IDLE_MS = 35_000L
    const val CHECK_MS = 22_000L
    const val ACK_MS = 5_000L
  }
}
