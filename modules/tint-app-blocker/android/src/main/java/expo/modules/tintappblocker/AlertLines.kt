package expo.modules.tintappblocker

// The lines of the alerts the phone's blocking service posts itself (the app is closed, so it cannot ask the app for words).
// They are the SAME lines as src/schedule/alertCopy.ts (LEFT_2MIN_LINES, LEFT_10MIN_LINES, STOPPED_LINES); change them in both.
// No Android classes here, so it is tested on a plain JVM (jvm-tests/AlertLinesJvmTest.kt).
/** The colours of a pop-up alert card. Same palette as the app: black, white (breaks), orange, dark grey. */
internal enum class AlertLook(val bg: Int, val fg: Int) {
  BLACK(0xFF000000.toInt(), 0xFFFFFFFF.toInt()),
  WHITE(0xFFFFFFFF.toInt(), 0xFF000000.toInt()),
  ORANGE(0xFFFF6A00.toInt(), 0xFF000000.toInt()),
  GREY(0xFF292929.toInt(), 0xFFFFFFFF.toInt()),
  // The two other greys a schedule block can be (layout.ts BLOCK_COLORS), so a heads-up can match its block.
  GRAPHITE(0xFF434343.toInt(), 0xFFFFFFFF.toInt()),
  STONE(0xFF767676.toInt(), 0xFFFFFFFF.toInt());

  companion object {
    /** By name ("black", "orange" ...); anything else is black. */
    fun of(name: String?): AlertLook = entries.firstOrNull { it.name.equals(name, ignoreCase = true) } ?: BLACK
  }
}

internal object AlertLines {
  val LEFT_2MIN = listOf(
    "Hey, you stepped away. Your session is still running :O",
    "Your session is still going. Come back when you’re ready.",
    "Still with us? Your focus block is waiting.",
    "Looks like you stepped away. Let’s get back to it.",
    "Psst. Your session is still going. No pressure.",
    "Quick break? Your focus block is still here :)",
  )
  val LEFT_10MIN = listOf(
    "You’ve been away for 10 minutes. Ready to jump back in?",
    "Your session is still running. Let’s get back to it :(",
    "10 minutes away. No worries. Let’s keep going.",
    "Ready when you are. Your session is still here.",
    "Ten minutes already. Whenever you’re ready, we’re here :|",
    "Still away? No guilt. Let’s ease back in.",
  )
  val STOPPED = listOf(
    "TINT stopped. Tap to turn blocking back on :(",
    "Blocking is off. Tap to turn it back on.",
    "TINT stopped blocking. Tap to resume.",
    "Your blocking is paused. Tap to turn it back on.",
    "Uh oh, blocking stopped. Tap to switch it back on :O",
    "TINT took a nap. Tap to wake it up.",
  )

  /** Same as hashSeed in alertCopy.ts, so the phone and the app pick lines the same way. */
  fun hashSeed(seed: String): Long {
    var h = 5381L
    for (c in seed) h = ((h * 33L) xor c.code.toLong()) and 0xFFFFFFFFL
    return h
  }

  fun pick(pool: List<String>, seed: String): String = pool[(hashSeed(seed) % pool.size).toInt()]

  /** Title and body of "you left your session". [stage] is 1 (after 2 minutes) or 2 (after 10). */
  fun leftSession(seed: String, stage: Int, leftText: String): Pair<String, String> =
    "Out of session · $leftText" to pick(if (stage == 1) LEFT_2MIN else LEFT_10MIN, seed)

  fun stopped(seed: String): Pair<String, String> = "TINT stopped" to pick(STOPPED, seed)
}
