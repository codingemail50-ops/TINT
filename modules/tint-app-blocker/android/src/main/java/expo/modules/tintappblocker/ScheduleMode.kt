package expo.modules.tintappblocker

import java.util.TimeZone

// What the schedule says about THIS moment, for the always-on notification and for
// the blocking service. No Android classes in here, so it is tested on a plain JVM
// (jvm-tests/ScheduleModeJvmTest.kt) and mirrored in src/schedule/mode.ts.
//
//   WORK   a Work block is on and no Break is: the person's chosen apps are blocked.
//   BREAK  a Break block is on (even if a Work block overlaps it): nothing is blocked.
//   FREE   no block is on: nothing is blocked.
internal enum class SchedulePhase { WORK, BREAK, FREE }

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
  fun evaluate(
    blocks: List<ScheduleBlock>, nowMs: Long, tz: TimeZone = TimeZone.getDefault(), holidays: List<DateRange> = emptyList(),
  ): ScheduleState {
    val active = ScheduleEngine.activeOccurrences(blocks, nowMs, tz, holidays)
    val next = ScheduleEngine.nextOccurrence(blocks, nowMs, tz, holidays)
    // A Break wins over a Work block it overlaps: "break = everything unblocked".
    val breaks = active.filter { it.isBreak }
    if (breaks.isNotEmpty()) {
      val last = breaks.maxByOrNull { it.endMs }!!
      val first = breaks.first()
      return ScheduleState(SchedulePhase.BREAK, first.title, first.startMs, last.endMs, next, "${first.blockId}@${first.startMs}")
    }
    val work = active.filter { !it.isBreak }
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

  /** "42 min left", "1h 05m left", "30 s left". Rounds up so it never says 0 while time remains. */
  fun leftText(remainingMs: Long): String {
    val ms = remainingMs.coerceAtLeast(0L)
    if (ms < 60_000L) return "under 1 min left"
    val mins = (ms + 59_999L) / 60_000L
    return if (mins < 60L) "$mins min left" else "${mins / 60L}h ${"%02d".format(mins % 60L)}m left"
  }
}
