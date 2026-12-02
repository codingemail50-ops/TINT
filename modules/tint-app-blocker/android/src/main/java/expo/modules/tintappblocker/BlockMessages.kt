package expo.modules.tintappblocker

// What the block screen says when a blocked app is opened during the SCHEDULE (the 7 Day Lock In and the timer keep their own words):
//   sleep      funny "nini time" lines, so opening Instagram at 2 AM gets a smile and not a lecture
//   a named Work block   lines that name the block ("Chemistry is on. Phone down, pencil up.")
// A Work block with no name (or only "Work" / "Back to work") uses the general block-screen lines in BlockingForegroundService.
// No Android classes here, so it is tested on a plain JVM (jvm-tests/AlertLinesJvmTest.kt). Faces on about 1 line in 3, like every TINT message.
internal object BlockMessages {
  val SLEEP_LINES = listOf(
    "It’s nini time. Go back to sleep :)",
    "Shhh. Nini time. Your phone is sleeping too.",
    "Nini time! The scroll will still be here at breakfast.",
    "Sleepy brain, step away from the app.",
    "It’s late. Even TINT is yawning. Nini :P",
    "Nope. Nini time. Doomscrolling is not a sleep aid.",
    "The feed can wait. Your pillow cannot.",
    "Lights out, thumbs off.",
  )

  /** {title} is the block's name. */
  val WORK_LINES = listOf(
    "{title} is on. Phone down, brain on.",
    "{title} time. This app can wait :)",
    "Shh. {title} in progress.",
    "You’re in the middle of {title}. Keep going.",
    "{title} first. Scrolling later.",
    "Not now. {title} needs you :D",
  )

  private const val MAX_TITLE = 28

  /** True for names that say nothing about the task. */
  fun isGeneric(title: String): Boolean {
    val t = title.trim()
    return t.isEmpty() || t.equals("work", ignoreCase = true) || t.equals(ScheduleMode.BACK_TO_WORK, ignoreCase = true)
  }

  /** Big line and small line for a blocked app opened while sleeping. [untilText] is when sleep ends, like "7:00 AM". */
  fun sleep(seed: String, untilText: String): Pair<String, String> =
    AlertLines.pick(SLEEP_LINES, seed) to (if (untilText.isNotEmpty()) "Blocked while you sleep, until $untilText." else "Blocked while you sleep.")

  /** Big line and small line for a named Work block, or null when the block has no useful name. */
  fun work(seed: String, title: String, untilText: String): Pair<String, String>? {
    if (isGeneric(title)) return null
    val name = title.trim().let { if (it.length > MAX_TITLE) it.take(MAX_TITLE - 1).trimEnd() + "…" else it }
    return AlertLines.pick(WORK_LINES, seed).replace("{title}", name) to
      (if (untilText.isNotEmpty()) "This app is paused during $name, until $untilText." else "This app is paused during $name.")
  }
}
