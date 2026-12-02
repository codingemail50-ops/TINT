package expo.modules.tintappblocker

import java.util.TimeZone

// What the schedule says about THIS moment, for the always-on notification and for
// the blocking service. No Android classes in here, so it is tested on a plain JVM
// (jvm-tests/ScheduleModeJvmTest.kt) and mirrored in src/schedule/mode.ts.
//
//   WORK   a Work block is on and no Break is: the person's chosen apps are blocked.
//   BREAK  a Break block is on (even if a Work block overlaps it): nothing is blocked. If the person pressed "Get back to
//          work" the rest of that Break counts as a Work block called "Back to work" (same key, so it is counted and ticked
//          like any other).
//   SLEEP  the person's sleep is on (only sent when "block apps while I sleep" is switched on) and no Work or Break block is:
//          the chosen apps are blocked, but it is never counted as focus, has no Leave / emergency and sends no reminders.
//   FREE   no block is on: nothing is blocked.
internal enum class SchedulePhase { WORK, BREAK, SLEEP, FREE }

internal data class ScheduleState(
  val phase: SchedulePhase,
  /** Title of the block that is on (empty when FREE). */
  val title: String,
  /** When the block that is on started (0 when FREE). */
  val startMs: Long,
  /** When the current phase's block ends (0 when FREE). */
  val untilMs: Long,
  /** The next block that starts after now (null if none within a week). */
  val next: Occurrence?,
  /** Names this one occurrence of a block ("id@startMs"), so "the person left THIS session" can be remembered. "" when FREE. */
  val key: String = "",
)

internal object ScheduleMode {
  const val BACK_TO_WORK = "Back to work"

  fun evaluate(
    blocks: List<ScheduleBlock>, nowMs: Long, tz: TimeZone = TimeZone.getDefault(), holidays: List<DateRange> = emptyList(),
    skippedBreakKey: String = "",
  ): ScheduleState {
    val active = ScheduleEngine.activeOccurrences(blocks, nowMs, tz, holidays)
    val next = ScheduleEngine.nextOccurrence(blocks, nowMs, tz, holidays)
    // A Break wins over a Work block it overlaps: "break = everything unblocked".
    val breaks = active.filter { it.isBreak && !it.isSleep }
    if (breaks.isNotEmpty()) {
      val last = breaks.maxByOrNull { it.endMs }!!
      val first = breaks.first()
      val key = "${first.blockId}@${first.startMs}"
      if (key == skippedBreakKey) return ScheduleState(SchedulePhase.WORK, BACK_TO_WORK, first.startMs, last.endMs, next, key)
      return ScheduleState(SchedulePhase.BREAK, first.title, first.startMs, last.endMs, next, key)
    }
    val work = active.filter { !it.isBreak && !it.isSleep }
    val sleeping = active.filter { it.isSleep }
    if (work.isEmpty() && sleeping.isNotEmpty()) {
      val first = sleeping.first()
      return ScheduleState(SchedulePhase.SLEEP, first.title, first.startMs, sleeping.maxOf { it.endMs }, next, "${first.blockId}@${first.startMs}")
    }
    if (work.isNotEmpty()) {
      val first = work.first()
      return ScheduleState(SchedulePhase.WORK, first.title, first.startMs, work.maxOf { it.endMs }, next, "${first.blockId}@${first.startMs}")
    }
    return ScheduleState(SchedulePhase.FREE, "", 0L, 0L, next)
  }

  /** Which "you left your session" reminder is due for someone away for [awayMs], given the last one sent
   *  ([stage] 0, 1 or 2): 1 after 2 minutes, 2 after 10, 0 = none. */
  fun dueLeaveReminder(awayMs: Long, stage: Int): Int = when {
    stage < 1 && awayMs >= 2 * 60_000L -> 1
    stage < 2 && awayMs >= 10 * 60_000L -> 2
    else -> 0
  }

  /** The big countdown: "42:07", or "1:42:07" from an hour up. Rounds up. */
  fun countdownText(remainingMs: Long): String {
    val total = (remainingMs.coerceAtLeast(0L) + 999L) / 1000L
    val h = total / 3600L; val m = (total % 3600L) / 60L; val s = total % 60L
    return if (h > 0L) "$h:${"%02d".format(m)}:${"%02d".format(s)}" else "${"%02d".format(m)}:${"%02d".format(s)}"
  }

  /** "42 min left", "1h 05m left", "30 s left". Rounds up so it never says 0 while time remains. */
  fun leftText(remainingMs: Long): String {
    val ms = remainingMs.coerceAtLeast(0L)
    if (ms < 60_000L) return "under 1 min left"
    val mins = (ms + 59_999L) / 60_000L
    return if (mins < 60L) "$mins min left" else "${mins / 60L}h ${"%02d".format(mins % 60L)}m left"
  }
}
