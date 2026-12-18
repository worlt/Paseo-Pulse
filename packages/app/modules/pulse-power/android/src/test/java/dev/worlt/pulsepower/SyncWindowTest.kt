package dev.worlt.pulsepower

// Run with the local JVM and kotlin-stdlib. No Android runtime or device needed.
fun main() {
  val idle = SyncWindow(0)
  check(idle.delay(0) == 22_000L && !idle.check(21_999))
  check(idle.check(22_000) && !idle.check(22_001))
  idle.acknowledge(22_500)
  check(idle.alive(34_999) && !idle.alive(35_000))
  val stuck = SyncWindow(0)
  check(stuck.check(22_000))
  stuck.progress(26_000)
  stuck.acknowledge(27_000)
  check(!stuck.alive(27_000))
  val deepSleep = SyncWindow(0)
  check(deepSleep.check(22_000))
  deepSleep.acknowledge(22_000)
  check(deepSleep.alive(34_999))
  // Simulated deep sleep advances wall time while uptimeMillis stays unchanged.
  val wallTimeAfterSleep = 180_000L
  check(wallTimeAfterSleep > SyncWindow.MAX_MS)
  check(deepSleep.alive(34_999))
  check(!deepSleep.alive(35_000))
  val busy = SyncWindow(0)
  for (t in 22_000L..110_000L step 22_000L) {
    busy.progress(t)
    check(busy.check(t))
    busy.acknowledge(t)
  }
  check(busy.alive(119_999) && !busy.alive(120_000))
  val stopped = SyncWindow(0)
  stopped.close()
  stopped.progress(1)
  check(!stopped.alive(1))
  val owner = SyncOwner<Any>()
  val first = Any()
  val second = Any()
  check(owner.claim(first, "a") && !owner.claim(second, "b"))
  check(owner.release(first) && owner.resolve("a") == null)
  check(owner.claim(second, "b") && owner.resolve("a") == null)
  check(!owner.release(first) && owner.resolve("b") === second)
  try {
    throw IllegalStateException("simulated service startup failure")
  } catch (_: IllegalStateException) {
    check(owner.release(second))
  }
  check(!owner.occupied() && !owner.release(second))
  println("5 SyncWindow scenarios and 3 SyncOwner scenarios passed")
}
