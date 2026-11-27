package expo.modules.tintappblocker

import java.util.TimeZone

// Plain-JVM test for ScheduleEngine.kt. Needs the generated GENERATED_VECTORS
// (scripts/gen-schedule-vectors-kotlin.mjs). Run it with jvm-tests/run.sh.
private var fails = 0
private var passes = 0
private fun check(name: String, ok: Boolean, detail: String = "") {
  if (ok) passes++ else { fails++; println("FAIL $name $detail") }
}

fun main() {
  for (g in GENERATED_VECTORS) {
    val tz = TimeZone.getTimeZone(g.tz)
    for (c in g.active) {
      val label = "${g.tz}: ${c.name}"
      val active = ScheduleEngine.activeOccurrences(g.blocks, c.nowMs, tz, g.holidays)
      check("$label / active", active.map { it.blockId } == c.activeIds, "got ${active.map { it.blockId }} want ${c.activeIds}")
      check("$label / apps", ScheduleEngine.blockedApps(active) == c.blockedApps, "got ${ScheduleEngine.blockedApps(active)} want ${c.blockedApps}")
      val boundary = ScheduleEngine.nextBoundaryMs(g.blocks, c.nowMs, tz, g.holidays)
      check("$label / boundary", boundary == c.nextBoundaryMs, "got $boundary want ${c.nextBoundaryMs}")
      val next = ScheduleEngine.nextOccurrence(g.blocks, c.nowMs, tz, g.holidays)
      check("$label / next block", next?.blockId == c.nextStartBlock && next?.startMs == c.nextStartMs, "got ${next?.blockId}@${next?.startMs} want ${c.nextStartBlock}@${c.nextStartMs}")
    }
    for (a in g.alerts) {
      val got = ScheduleEngine.alertsBetween(g.blocks, a.fromMs, a.toMs, a.preStartMs, a.preEndMs, tz, g.holidays).map { Triple(it.atMs, it.kind, it.blockId) }
      check("${g.tz}: alerts: ${a.name}", got == a.expect, "got $got want ${a.expect}")
    }
  }
  println(if (fails == 0) "ALL PASS ($passes checks)" else "$fails FAILED, $passes passed")
  if (fails > 0) System.exit(1)
}
