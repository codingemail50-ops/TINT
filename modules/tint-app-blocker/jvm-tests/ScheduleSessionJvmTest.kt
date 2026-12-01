package expo.modules.tintappblocker

import android.content.Context
import java.util.Calendar
import java.util.TimeZone
import org.json.JSONObject

private var fails = 0
private var passes = 0
private fun check(name: String, ok: Boolean, detail: String = "") {
  if (ok) passes++ else { fails++; println("FAIL $name $detail") }
}

private fun at(day: Int, h: Int, m: Int = 0): Long =
  Calendar.getInstance(TimeZone.getDefault()).apply { clear(); set(2026, 10, day, h, m, 0) }.timeInMillis

fun main() {
  TimeZone.setDefault(TimeZone.getTimeZone("Asia/Kolkata"))
  val ctx = Context()
  val plan = """{"apps":["com.instagram.android"],"blocks":[
    {"id":"w","title":"Deep work","days":[4],"startMin":540,"endMin":660,"kind":"work","enabled":true},
    {"id":"b","title":"Break","days":[4],"startMin":660,"endMin":690,"kind":"break","enabled":true}]}"""
  check("save plan", SchedulePlanPrefs.save(ctx, plan))

  // Thursday 26 Nov 2026, 9:30: a Work block is on.
  var o = JSONObject(ScheduleSessionStore.snapshotJson(ctx, at(26, 9, 30)))
  check("work on", o.getString("phase") == "work" && o.getString("title") == "Deep work" && o.getBoolean("blocking") && !o.getBoolean("left"), "$o")
  check("work times", o.getLong("startMs") == at(26, 9) && o.getLong("endMs") == at(26, 11), "$o")
  check("next is the break", o.getString("nextTitle") == "Break" && o.getBoolean("nextIsBreak"), "$o")

  // Leave: not blocking, remembered, and ends with the block.
  val key = o.getString("key")
  ScheduleSessionStore.leave(ctx, key, at(26, 9, 40))
  o = JSONObject(ScheduleSessionStore.snapshotJson(ctx, at(26, 9, 45)))
  check("left", o.getBoolean("left") && !o.getBoolean("blocking") && o.getLong("leftAtMs") == at(26, 9, 40), "$o")
  o = JSONObject(ScheduleSessionStore.snapshotJson(ctx, at(26, 11, 5)))
  check("a break is never 'left'", o.getString("phase") == "break" && !o.getBoolean("left"), "$o")
  ScheduleSessionStore.resume(ctx)
  o = JSONObject(ScheduleSessionStore.snapshotJson(ctx, at(26, 9, 50)))
  check("resumed", !o.getBoolean("left") && o.getBoolean("blocking"), "$o")

  // Emergency: 5 minutes, 2 a day, then refused; a new day starts again.
  check("emergency 1", ScheduleSessionStore.emergency(ctx, at(26, 9, 55), key))
  o = JSONObject(ScheduleSessionStore.snapshotJson(ctx, at(26, 9, 57)))
  check("unblocked during emergency", !o.getBoolean("blocking") && o.getLong("emergencyUntilMs") == at(26, 10, 0) && o.getInt("emergencyUsed") == 1, "$o")
  o = JSONObject(ScheduleSessionStore.snapshotJson(ctx, at(26, 10, 1)))
  check("blocking again after 5 minutes", o.getBoolean("blocking") && o.getLong("emergencyUntilMs") == 0L, "$o")
  check("emergency 2", ScheduleSessionStore.emergency(ctx, at(26, 10, 30), key))
  check("emergency 3 refused", !ScheduleSessionStore.emergency(ctx, at(26, 10, 40), key))
  check("used today", ScheduleSessionStore.emergencyUsedToday(ctx, at(26, 10, 41)) == 2)
  check("new day gives 2 again", ScheduleSessionStore.emergencyUsedToday(ctx, at(27, 9)) == 0 && ScheduleSessionStore.emergency(ctx, at(27, 9, 5), key))

  // An emergency unblock does not carry over into the next block, and nothing counts without the permissions.
  ScheduleSessionStore.resume(ctx)
  SchedulePlanPrefs.save(ctx, """{"apps":["a"],"blocks":[
    {"id":"w1","title":"One","days":[4],"startMin":540,"endMin":600,"enabled":true},
    {"id":"w2","title":"Two","days":[4],"startMin":600,"endMin":660,"enabled":true}]}""")
  val k1 = JSONObject(ScheduleSessionStore.snapshotJson(ctx, at(26, 9, 57))).getString("key")
  ScheduleSessionStore.emergency(ctx, at(26, 9, 57), k1)
  o = JSONObject(ScheduleSessionStore.snapshotJson(ctx, at(26, 9, 58)))
  check("unblocked inside its block", !o.getBoolean("blocking") && o.getLong("emergencyUntilMs") > 0L, "$o")
  o = JSONObject(ScheduleSessionStore.snapshotJson(ctx, at(26, 10, 1)))
  check("the next block blocks even inside the 5 minutes", o.getString("title") == "Two" && o.getBoolean("blocking") && o.getLong("emergencyUntilMs") == 0L, "$o")
  o = JSONObject(ScheduleSessionStore.snapshotJson(ctx, at(26, 10, 30), permitted = false))
  check("without permission it is not blocking", !o.getBoolean("blocking") && !o.getBoolean("permitted"), "$o")
  SchedulePlanPrefs.save(ctx, plan)

  // Focus minutes are summed per day; old days are dropped.
  ScheduleSessionStore.addFocus(ctx, 60_000L, at(26, 10))
  ScheduleSessionStore.addFocus(ctx, 90_000L, at(26, 12))
  ScheduleSessionStore.addFocus(ctx, 5_000L, at(27, 9))
  ScheduleSessionStore.addFocus(ctx, 0L, at(27, 9))
  // Per block: kept apart by block and summed within it.
  ScheduleSessionStore.addFocus(ctx, 120_000L, at(27, 10), "w@${at(27, 9)}", at(27, 11), "Deep work")
  ScheduleSessionStore.addFocus(ctx, 30_000L, at(27, 10, 30), "w@${at(27, 9)}", at(27, 11), "Deep work")
  ScheduleSessionStore.addFocus(ctx, 45_000L, at(27, 14), "w@${at(27, 13)}", at(27, 15), "")
  val blocks = JSONObject(ScheduleSessionStore.focusBlocksJson(ctx))
  val b1 = blocks.getJSONObject("w@${at(27, 9)}")
  check("focus per block", b1.getLong("ms") == 150_000L && blocks.getJSONObject("w@${at(27, 13)}").getLong("ms") == 45_000L && blocks.length() == 2, "$blocks")
  check("block end and title are kept for the tick", b1.getLong("endMs") == at(27, 11) && b1.getString("title") == "Deep work", "$b1")
  check("start of a block key", ScheduleSessionStore.startOf("w@${at(27, 9)}") == at(27, 9) && ScheduleSessionStore.startOf("junk") == null)
  val stats = JSONObject(ScheduleSessionStore.focusStatsJson(ctx))
  check("focus per day", stats.getLong("20261126") == 150_000L && stats.getLong("20261127") == 5_000L + 120_000L + 30_000L + 45_000L && stats.length() == 2, "$stats")
  ScheduleSessionStore.addFocus(ctx, 1_000L, at(26, 10) + 60L * 86_400_000L)
  check("old days dropped", !JSONObject(ScheduleSessionStore.focusStatsJson(ctx)).has("20261126"))
  check("old blocks dropped", JSONObject(ScheduleSessionStore.focusBlocksJson(ctx)).length() == 0)
  ScheduleSessionStore.addFocus(ctx, 5_000L, at(27, 9), "x@${at(27, 9)}")
  check("a block is kept", JSONObject(ScheduleSessionStore.focusBlocksJson(ctx)).length() == 1)
  ScheduleSessionStore.clearFocus(ctx)
  check("signing out forgets counted time", JSONObject(ScheduleSessionStore.focusBlocksJson(ctx)).length() == 0 && JSONObject(ScheduleSessionStore.focusStatsJson(ctx)).length() == 0)

  // "Get back to work": the Break turns into Work for the rest of it, is counted and ticked, and the choice ends with the break.
  SchedulePlanPrefs.save(ctx, """{"apps":["a"],"blocks":[
    {"id":"w","title":"Study","days":[4],"startMin":540,"endMin":600,"enabled":true},
    {"id":"b","title":"Break","days":[4],"startMin":600,"endMin":660,"kind":"break","enabled":true}]}""")
  o = JSONObject(ScheduleSessionStore.snapshotJson(ctx, at(26, 10, 10)))
  check("a break is not blocking", o.getString("phase") == "break" && !o.getBoolean("blocking"), "$o")
  val breakKey = o.getString("key")
  ScheduleSessionStore.skipBreak(ctx, breakKey)
  o = JSONObject(ScheduleSessionStore.snapshotJson(ctx, at(26, 10, 11)))
  check("after Get back to work it is blocking, called Back to work", o.getString("phase") == "work" && o.getString("title") == "Back to work" && o.getBoolean("blocking") && o.getString("key") == breakKey, "$o")
  check("it ends when the break ends", o.getLong("endMs") == at(26, 11), "$o")
  ScheduleSessionStore.leave(ctx, breakKey, at(26, 10, 20))
  o = JSONObject(ScheduleSessionStore.snapshotJson(ctx, at(26, 10, 25)))
  check("it can be left like any Work block", o.getBoolean("left") && !o.getBoolean("blocking") && o.getLong("leftAtMs") == at(26, 10, 20), "$o")
  ScheduleSessionStore.resume(ctx)
  ScheduleSessionStore.clearSkippedBreak(ctx)
  o = JSONObject(ScheduleSessionStore.snapshotJson(ctx, at(26, 10, 30)))
  check("cleared: it is a break again", o.getString("phase") == "break", "$o")
  SchedulePlanPrefs.save(ctx, plan)

  // The phone stopped the service: a restart long after the last beat is remembered; a restart soon after is not; no schedule resets it.
  ScheduleSessionStore.resetBeat(ctx)
  ScheduleSessionStore.noteServiceStart(ctx, at(28, 9))
  check("first start ever: no gap", ScheduleSessionStore.gapFrom(ctx) == 0L)
  ScheduleSessionStore.beat(ctx, at(28, 9))
  ScheduleSessionStore.noteServiceStart(ctx, at(28, 9, 3))
  check("restart 3 minutes after the last beat: no gap", ScheduleSessionStore.gapFrom(ctx) == 0L)
  ScheduleSessionStore.noteServiceStart(ctx, at(28, 15))
  check("restart 6 hours after the last beat: a gap", ScheduleSessionStore.gapFrom(ctx) == at(28, 9) && ScheduleSessionStore.gapTo(ctx) == at(28, 15))
  o = JSONObject(ScheduleSessionStore.snapshotJson(ctx, at(28, 15, 1)))
  check("the snapshot carries the gap", o.getLong("gapFromMs") == at(28, 9) && o.getLong("gapToMs") == at(28, 15), "$o")
  ScheduleSessionStore.resetBeat(ctx)
  check("no schedule: the gap is forgotten", ScheduleSessionStore.gapFrom(ctx) == 0L)

  // No apps picked: the block shows but nothing is blocked (so nothing counts).
  SchedulePlanPrefs.save(ctx, """{"apps":[],"blocks":[{"id":"w","title":"X","days":[4],"startMin":540,"endMin":660,"enabled":true}]}""")
  o = JSONObject(ScheduleSessionStore.snapshotJson(ctx, at(26, 9, 30)))
  check("no apps = not blocking", o.getString("phase") == "work" && !o.getBoolean("hasApps") && !o.getBoolean("blocking"), "$o")

  // Plan cleared.
  SchedulePlanPrefs.save(ctx, "")
  o = JSONObject(ScheduleSessionStore.snapshotJson(ctx, at(26, 9, 30)))
  check("cleared", !o.getBoolean("on") && o.getString("phase") == "off", "$o")

  println(if (fails == 0) "ALL PASS ($passes checks)" else "$fails FAILED, $passes passed")
  if (fails > 0) System.exit(1)
}
