package expo.modules.tintappblocker

import java.util.Calendar
import java.util.TimeZone

// The schedule engine, native side. The same rules as src/schedule/engine.ts, kept
// in step by running BOTH against src/schedule/schedule-vectors.json
// (see modules/tint-app-blocker/jvm-tests/README.md). No Android classes in here
// on purpose, so it can be tested on a plain JVM, and so the blocking service can
// ask it "is a block on right now?" with the app closed.
//
// Times are the phone's local wall clock as minutes after midnight, so "9:00 every
// weekday" stays 9:00 across daylight saving changes. A block whose end is not
// after its start runs past midnight into the next day. A block placed inside a
// daylight-saving gap (a local time that does not exist) is not specified.

internal data class ScheduleBlock(
  val id: String,
  val title: String,
  /** Repeat days, JavaScript style: 0 = Sunday ... 6 = Saturday. */
  val days: Set<Int>,
  /** A one-off block on this local date (YYYY-MM-DD); then [days] is ignored. */
  val date: String?,
  /** Minutes after local midnight, 0..1439. */
  val startMin: Int,
  /** Minutes after local midnight, 1..1440. End <= start means "next day". */
  val endMin: Int,
  /** Package names to cover while it runs. */
  val apps: Set<String>,
  val enabled: Boolean,
  /** Start dates (YYYY-MM-DD) on which a repeating block is skipped. */
  val skipDates: Set<String>,
  /** A Break: time off. Nothing is blocked while it is on. */
  val isBreak: Boolean = false,
  /** The person's sleep (only when "block apps while I sleep" is on): blocks the chosen apps, is never counted as focus. */
  val isSleep: Boolean = false,
)

/** Days off: every REPEATING block whose start date falls in the range is skipped
 *  (both dates included). One-off blocks still run. */
internal data class DateRange(val id: String, val title: String, val startDate: String, val endDate: String)

internal data class Occurrence(
  val blockId: String,
  val title: String,
  val apps: Set<String>,
  val startMs: Long,
  val endMs: Long,
  /** Local date the occurrence starts on (YYYY-MM-DD). */
  val startDate: String,
  val isBreak: Boolean = false,
  val isSleep: Boolean = false,
)

/** Declared in the order alerts are sorted when they share a moment. */
internal enum class AlertKind { PRE_START, START, PRE_END, END }

internal data class ScheduleAlert(
  val atMs: Long,
  val kind: AlertKind,
  val blockId: String,
  val title: String,
  val startMs: Long,
  val endMs: Long,
)

internal object ScheduleEngine {
  const val DAY_MS = 86_400_000L
  /** How long before a block starts / ends its reminder goes out. */
  const val DEFAULT_PRE_START_MS = 10 * 60_000L
  const val DEFAULT_PRE_END_MS = 5 * 60_000L

  private data class Ymd(val y: Int, val m: Int, val d: Int) // m is 1..12
  private fun Ymd.key() = y * 10_000 + m * 100 + d
  private fun Ymd.text() = "%04d-%02d-%02d".format(y, m, d)

  private fun calendar(tz: TimeZone): Calendar = Calendar.getInstance(tz).apply { clear() }

  private fun ymdOf(ms: Long, tz: TimeZone): Ymd {
    val c = Calendar.getInstance(tz)
    c.timeInMillis = ms
    return Ymd(c.get(Calendar.YEAR), c.get(Calendar.MONTH) + 1, c.get(Calendar.DAY_OF_MONTH))
  }

  // Noon, not midnight: a day that starts inside a daylight-saving change cannot
  // shift the date.
  private fun addDays(t: Ymd, n: Int, tz: TimeZone): Ymd {
    val c = calendar(tz)
    c.set(t.y, t.m - 1, t.d + n, 12, 0, 0)
    return Ymd(c.get(Calendar.YEAR), c.get(Calendar.MONTH) + 1, c.get(Calendar.DAY_OF_MONTH))
  }

  private fun dayOfWeek(t: Ymd, tz: TimeZone): Int {
    val c = calendar(tz)
    c.set(t.y, t.m - 1, t.d, 12, 0, 0)
    return c.get(Calendar.DAY_OF_WEEK) - 1 // Calendar: Sunday = 1
  }

  /** The instant of local wall-clock [minute] (0..1440) on date [t]. */
  private fun atMinute(t: Ymd, minute: Int, tz: TimeZone): Long {
    val c = calendar(tz)
    c.set(t.y, t.m - 1, t.d, minute / 60, minute % 60, 0)
    return c.timeInMillis
  }

  private fun inHoliday(key: String, holidays: List<DateRange>): Boolean =
    holidays.any { it.startDate <= key && key <= it.endDate }

  private fun appliesOn(b: ScheduleBlock, t: Ymd, tz: TimeZone, holidays: List<DateRange>): Boolean {
    if (!b.enabled) return false
    val key = t.text()
    if (b.skipDates.contains(key)) return false
    if (b.date != null) return b.date == key
    if (inHoliday(key, holidays)) return false
    return b.days.contains(dayOfWeek(t, tz))
  }

  private fun occurrenceOn(b: ScheduleBlock, t: Ymd, tz: TimeZone): Occurrence {
    val startMs = atMinute(t, b.startMin, tz)
    val endMs = if (b.endMin > b.startMin) atMinute(t, b.endMin, tz) else atMinute(addDays(t, 1, tz), b.endMin, tz)
    return Occurrence(b.id, b.title, b.apps, startMs, endMs, t.text(), b.isBreak, b.isSleep)
  }

  /** Every occurrence that overlaps [fromMs, toMs), earliest start first. */
  fun occurrencesOverlapping(
    blocks: List<ScheduleBlock>, fromMs: Long, toMs: Long, tz: TimeZone = TimeZone.getDefault(), holidays: List<DateRange> = emptyList(),
  ): List<Occurrence> {
    val out = ArrayList<Occurrence>()
    val last = ymdOf(toMs, tz)
    // A block can run up to a day, so one that started yesterday may still be on.
    var t = addDays(ymdOf(fromMs, tz), -1, tz)
    while (t.key() <= last.key()) {
      for (b in blocks) {
        if (!appliesOn(b, t, tz, holidays)) continue
        val o = occurrenceOn(b, t, tz)
        if (o.endMs > fromMs && o.startMs < toMs) out.add(o)
      }
      t = addDays(t, 1, tz)
    }
    return out.sortedWith(compareBy<Occurrence> { it.startMs }.thenBy { it.blockId })
  }

  /** Blocks that are on at [nowMs], the one that started last first. A block is on
   *  from its start up to, but not including, its end. */
  fun activeOccurrences(
    blocks: List<ScheduleBlock>, nowMs: Long, tz: TimeZone = TimeZone.getDefault(), holidays: List<DateRange> = emptyList(),
  ): List<Occurrence> =
    occurrencesOverlapping(blocks, nowMs, nowMs + 1, tz, holidays)
      .filter { it.startMs <= nowMs && nowMs < it.endMs }
      .sortedWith(compareByDescending<Occurrence> { it.startMs }.thenBy { it.blockId })

  /** The next moment after [nowMs] when a block starts or ends, or null. */
  fun nextBoundaryMs(
    blocks: List<ScheduleBlock>, nowMs: Long, tz: TimeZone = TimeZone.getDefault(), holidays: List<DateRange> = emptyList(), horizonDays: Int = 8,
  ): Long? {
    var best: Long? = null
    for (o in occurrencesOverlapping(blocks, nowMs, nowMs + horizonDays * DAY_MS, tz, holidays)) {
      for (t in longArrayOf(o.startMs, o.endMs)) {
        if (t > nowMs && (best == null || t < best)) best = t
      }
    }
    return best
  }

  /** The next block that starts after [nowMs] ("Next: Study 9:00"), or null. */
  fun nextOccurrence(
    blocks: List<ScheduleBlock>, nowMs: Long, tz: TimeZone = TimeZone.getDefault(), holidays: List<DateRange> = emptyList(), horizonDays: Int = 8,
  ): Occurrence? =
    occurrencesOverlapping(blocks, nowMs, nowMs + horizonDays * DAY_MS, tz, holidays).firstOrNull { it.startMs > nowMs }

  /** Apps to cover for these occurrences (the union, sorted). */
  fun blockedApps(active: List<Occurrence>): List<String> = active.flatMap { it.apps }.toSortedSet().toList()

  /** Alerts due in (fromMs, toMs]: [preStartMs] before a block starts, when it starts,
   *  [preEndMs] before it ends, and when it ends. The "before the end" alert is left
   *  out for a block that is not longer than [preEndMs]. */
  fun alertsBetween(
    blocks: List<ScheduleBlock>, fromMs: Long, toMs: Long,
    preStartMs: Long = DEFAULT_PRE_START_MS, preEndMs: Long = DEFAULT_PRE_END_MS,
    tz: TimeZone = TimeZone.getDefault(), holidays: List<DateRange> = emptyList(),
  ): List<ScheduleAlert> {
    val out = ArrayList<ScheduleAlert>()
    val pad = maxOf(preStartMs, preEndMs)
    for (o in occurrencesOverlapping(blocks, fromMs - pad, toMs + pad, tz, holidays)) {
      fun alert(at: Long, kind: AlertKind) = ScheduleAlert(at, kind, o.blockId, o.title, o.startMs, o.endMs)
      val candidates = ArrayList<ScheduleAlert>()
      candidates.add(alert(o.startMs - preStartMs, AlertKind.PRE_START))
      candidates.add(alert(o.startMs, AlertKind.START))
      if (o.endMs - o.startMs > preEndMs) candidates.add(alert(o.endMs - preEndMs, AlertKind.PRE_END))
      candidates.add(alert(o.endMs, AlertKind.END))
      for (c in candidates) if (c.atMs > fromMs && c.atMs <= toMs) out.add(c)
    }
    return out.sortedWith(compareBy<ScheduleAlert> { it.atMs }.thenBy { it.kind.ordinal }.thenBy { it.blockId })
  }
}
