package expo.modules.tintappblocker

import java.util.Calendar
import java.util.TimeZone

// Plain-JVM test for ScheduleMode.kt (Work / Break / Free). Run: jvm-tests/run-mode.sh
private var fails = 0
private var passes = 0
private fun check(name: String, ok: Boolean, detail: String = "") {
  if (ok) passes++ else { fails++; println("FAIL $name $detail") }
}

private val tz = TimeZone.getTimeZone("Asia/Kolkata")
// 2026-11-26 is a Thursday.
private fun at(day: Int, h: Int, m: Int = 0, s: Int = 0): Long =
  Calendar.getInstance(tz).apply { clear(); set(2026, 10, day, h, m, s) }.timeInMillis

private fun block(id: String, startMin: Int, endMin: Int, isBreak: Boolean = false, days: Set<Int> = setOf(4), enabled: Boolean = true, date: String? = null) =
  ScheduleBlock(id, id, days, date, startMin, endMin, emptySet(), enabled, emptySet(), isBreak)

fun main() {
  val work = block("work", 540, 720)            // 9:00-12:00
  val brk = block("break", 720, 780, true)      // 12:00-13:00
  val work2 = block("work2", 780, 900)          // 13:00-15:00
  val all = listOf(work, brk, work2)

  var s = ScheduleMode.evaluate(all, at(26, 10), tz)
  check("work on", s.phase == SchedulePhase.WORK && s.title == "work" && s.untilMs == at(26, 12), "$s")
  check("work: next is the break", s.next?.blockId == "break" && s.next?.isBreak == true, "${s.next}")

  check("work key and start", s.key == "work@${at(26, 9)}" && s.startMs == at(26, 9), "$s")

  s = ScheduleMode.evaluate(all, at(26, 12), tz)
  check("break key and start", s.key == "break@${at(26, 12)}" && s.startMs == at(26, 12), "$s")
  check("break starts exactly at its start", s.phase == SchedulePhase.BREAK && s.untilMs == at(26, 13), "$s")

  s = ScheduleMode.evaluate(all, at(26, 11, 59, 59), tz)
  check("one second before the break is still work", s.phase == SchedulePhase.WORK, "$s")

  s = ScheduleMode.evaluate(all, at(26, 13), tz)
  check("work again at the break's end", s.phase == SchedulePhase.WORK && s.title == "work2", "$s")

  s = ScheduleMode.evaluate(all, at(26, 8), tz)
  check("free before the first block", s.phase == SchedulePhase.FREE && s.next?.blockId == "work" && s.untilMs == 0L && s.key == "" && s.startMs == 0L, "$s")

  s = ScheduleMode.evaluate(all, at(26, 16), tz)
  check("free after the last block, next is tomorrow? (not a Friday block)", s.phase == SchedulePhase.FREE, "$s")

  // A Break overlapping a Work block wins.
  val over = listOf(block("w", 540, 720), block("b", 600, 630, true))
  s = ScheduleMode.evaluate(over, at(26, 10, 10), tz)
  check("break wins over an overlapping work block", s.phase == SchedulePhase.BREAK && s.untilMs == at(26, 10, 30), "$s")
  s = ScheduleMode.evaluate(over, at(26, 10, 30), tz)
  check("work resumes when the overlapping break ends", s.phase == SchedulePhase.WORK && s.untilMs == at(26, 12), "$s")

  // Disabled blocks and other days do nothing.
  s = ScheduleMode.evaluate(listOf(block("off", 540, 720, enabled = false)), at(26, 10), tz)
  check("disabled block", s.phase == SchedulePhase.FREE, "$s")
  s = ScheduleMode.evaluate(listOf(block("fri", 540, 720, days = setOf(5))), at(26, 10), tz)
  check("a block on another weekday", s.phase == SchedulePhase.FREE && s.next?.startDate == "2026-11-27", "$s")

  // Past midnight.
  val night = listOf(block("night", 1320, 60, days = setOf(0, 1, 2, 3, 4, 5, 6)))
  s = ScheduleMode.evaluate(night, at(27, 0, 30), tz)
  check("a block that runs past midnight is on after midnight", s.phase == SchedulePhase.WORK && s.untilMs == at(27, 1), "$s")

  // A one-off break on a date.
  val one = listOf(block("w", 0, 1440, days = emptySet(), date = "2026-11-26"), block("b", 600, 660, true, days = emptySet(), date = "2026-11-26"))
  s = ScheduleMode.evaluate(one, at(26, 10, 5), tz)
  check("one-off break inside an all-day work block", s.phase == SchedulePhase.BREAK, "$s")

  // "Get back to work" during a Break: the rest of the Break is a Work block called "Back to work" (same key, same end).
  val brkKey = "break@${at(26, 12)}"
  s = ScheduleMode.evaluate(all, at(26, 12, 20), tz, emptyList(), brkKey)
  check("skipped break is work", s.phase == SchedulePhase.WORK && s.title == "Back to work" && s.key == brkKey && s.untilMs == at(26, 13) && s.startMs == at(26, 12), "$s")
  s = ScheduleMode.evaluate(all, at(26, 12, 20), tz, emptyList(), "other@1")
  check("another break key does not skip this one", s.phase == SchedulePhase.BREAK, "$s")
  s = ScheduleMode.evaluate(all, at(26, 13, 5), tz, emptyList(), brkKey)
  check("when the break is over the next block is normal", s.phase == SchedulePhase.WORK && s.title == "work2", "$s")

  check("countdown", ScheduleMode.countdownText(42 * 60_000L + 7_000L) == "42:07" && ScheduleMode.countdownText(102 * 60_000L) == "1:42:00" && ScheduleMode.countdownText(1L) == "00:01" && ScheduleMode.countdownText(-5L) == "00:00")

  // Left-session reminders: 2 minutes, then 10, then quiet; never the same one twice.
  check("no reminder at 1 min", ScheduleMode.dueLeaveReminder(60_000L, 0) == 0)
  check("first at 2 min", ScheduleMode.dueLeaveReminder(120_000L, 0) == 1)
  check("not again", ScheduleMode.dueLeaveReminder(5 * 60_000L, 1) == 0)
  check("second at 10 min", ScheduleMode.dueLeaveReminder(10 * 60_000L, 1) == 2)
  check("a late check skips straight to the second", ScheduleMode.dueLeaveReminder(30 * 60_000L, 0) == 1 && ScheduleMode.dueLeaveReminder(30 * 60_000L, 1) == 2)
  check("quiet after both", ScheduleMode.dueLeaveReminder(60 * 60_000L, 2) == 0)

  // Text.
  check("left: minutes", ScheduleMode.leftText(42 * 60_000L) == "42 min left", ScheduleMode.leftText(42 * 60_000L))
  check("left: rounds up", ScheduleMode.leftText(41 * 60_000L + 1L) == "42 min left", ScheduleMode.leftText(41 * 60_000L + 1L))
  check("left: hours", ScheduleMode.leftText(65 * 60_000L) == "1h 05m left", ScheduleMode.leftText(65 * 60_000L))
  check("left: exact hour", ScheduleMode.leftText(120 * 60_000L) == "2h 00m left", ScheduleMode.leftText(120 * 60_000L))
  check("left: under a minute", ScheduleMode.leftText(30_000L) == "under 1 min left", ScheduleMode.leftText(30_000L))
  check("left: zero", ScheduleMode.leftText(0L) == "under 1 min left", ScheduleMode.leftText(0L))

  // Sleep (the person's night, only sent when "block apps while I sleep" is on): blocks, but is its own phase.
  val sleepBlock = ScheduleBlock("sleep-n", "Sleep", emptySet(), "2026-11-26", 1380, 420, emptySet(), true, emptySet(), false, true)   // 23:00 -> 7:00
  val withSleep = all + sleepBlock
  s = ScheduleMode.evaluate(withSleep, at(26, 23, 30), tz)
  check("sleep phase at night", s.phase == SchedulePhase.SLEEP && s.title == "Sleep" && s.untilMs == at(27, 7), "$s")
  s = ScheduleMode.evaluate(withSleep, at(27, 3), tz)
  check("still sleep after midnight", s.phase == SchedulePhase.SLEEP, "$s")
  s = ScheduleMode.evaluate(withSleep, at(26, 10), tz)
  check("work wins over a sleep that is not on", s.phase == SchedulePhase.WORK && s.title == "work", "$s")
  val lateWork = block("late", 1380, 1440, false, setOf(4))                    // a Work block planned into the night
  s = ScheduleMode.evaluate(withSleep + lateWork, at(26, 23, 15), tz)
  check("a real Work block beats sleep", s.phase == SchedulePhase.WORK && s.title == "late", "$s")
  val lateBreak = block("lbreak", 1380, 1440, true, setOf(4))
  s = ScheduleMode.evaluate(withSleep + lateBreak, at(26, 23, 15), tz)
  check("a Break beats sleep", s.phase == SchedulePhase.BREAK, "$s")

  println(if (fails == 0) "ALL PASS ($passes checks)" else "$fails FAILED, $passes passed")
  if (fails > 0) System.exit(1)
}
