package expo.modules.tintappblocker

import android.content.Context
import org.json.JSONObject
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

// What the person did during a scheduled Work block, kept on the phone so it is right with TINT
// closed and after a restart. Same file as the plan (SchedulePlanPrefs), different keys.
//
//   left        "Leave session": this one occurrence of a Work block is no longer blocked until they come back.
//   emergency   a 5 minute unblock, 2 a day. Blocking comes back by itself.
//   focus       minutes (per day) in which the chosen apps were really being blocked: the only time that counts.
//   beat        the last time the blocking service said it was alive (for the health line in Settings).
internal object ScheduleSessionStore {
  const val EMERGENCY_LIMIT = 2
  const val EMERGENCY_MS = 5 * 60_000L
  private const val K_LEFT_KEY = "left_key"
  private const val K_LEFT_AT = "left_at"
  private const val K_LEFT_STAGE = "left_stage"
  private const val K_EMERG_UNTIL = "emerg_until"
  private const val K_EMERG_DAY = "emerg_day"
  private const val K_EMERG_USED = "emerg_used"
  private const val K_BEAT = "beat_ms"
  private const val FOCUS_PREFIX = "focus_"
  private const val FOCUS_KEEP_DAYS = 45

  private fun prefs(ctx: Context) = ctx.getSharedPreferences(SchedulePlanPrefs.PREFS_NAME, Context.MODE_PRIVATE)
  fun dayKey(ms: Long): String = SimpleDateFormat("yyyyMMdd", Locale.US).format(Date(ms))

  fun leftKey(ctx: Context): String = prefs(ctx).getString(K_LEFT_KEY, "") ?: ""
  fun leftAt(ctx: Context): Long = prefs(ctx).getLong(K_LEFT_AT, 0L)
  fun leftStage(ctx: Context): Int = prefs(ctx).getInt(K_LEFT_STAGE, 0)
  fun setLeftStage(ctx: Context, stage: Int) { prefs(ctx).edit().putInt(K_LEFT_STAGE, stage).apply() }

  fun leave(ctx: Context, key: String, now: Long) {
    prefs(ctx).edit().putString(K_LEFT_KEY, key).putLong(K_LEFT_AT, now).putInt(K_LEFT_STAGE, 0).apply()
  }

  /** Back in the session: clears "left" and any running emergency unblock. */
  fun resume(ctx: Context) {
    prefs(ctx).edit().remove(K_LEFT_KEY).remove(K_LEFT_AT).remove(K_LEFT_STAGE).putLong(K_EMERG_UNTIL, 0L).apply()
  }

  fun emergencyUntil(ctx: Context): Long = prefs(ctx).getLong(K_EMERG_UNTIL, 0L)

  fun emergencyUsedToday(ctx: Context, now: Long): Int {
    val p = prefs(ctx)
    return if (p.getString(K_EMERG_DAY, "") == dayKey(now)) p.getInt(K_EMERG_USED, 0) else 0
  }

  /** Starts a 5 minute unblock if one is left today. Returns false when none is. */
  fun emergency(ctx: Context, now: Long): Boolean {
    val used = emergencyUsedToday(ctx, now)
    if (used >= EMERGENCY_LIMIT) return false
    prefs(ctx).edit().putString(K_EMERG_DAY, dayKey(now)).putInt(K_EMERG_USED, used + 1).putLong(K_EMERG_UNTIL, now + EMERGENCY_MS).apply()
    return true
  }

  fun addFocus(ctx: Context, ms: Long, now: Long) {
    if (ms <= 0L) return
    val p = prefs(ctx)
    val key = FOCUS_PREFIX + dayKey(now)
    val edit = p.edit().putLong(key, p.getLong(key, 0L) + ms)
    val oldest = FOCUS_PREFIX + dayKey(now - FOCUS_KEEP_DAYS * 86_400_000L)
    for (k in p.all.keys) if (k.startsWith(FOCUS_PREFIX) && k < oldest) edit.remove(k)
    edit.apply()
  }

  fun focusMs(ctx: Context, day: String): Long = prefs(ctx).getLong(FOCUS_PREFIX + day, 0L)

  /** {"yyyyMMdd": ms} for every day kept. */
  fun focusStatsJson(ctx: Context): String {
    val out = JSONObject()
    try {
      for ((k, v) in prefs(ctx).all) if (k.startsWith(FOCUS_PREFIX) && v is Long) out.put(k.substring(FOCUS_PREFIX.length), v)
    } catch (e: Exception) { }
    return out.toString()
  }

  fun beat(ctx: Context, now: Long) { prefs(ctx).edit().putLong(K_BEAT, now).apply() }

  /** Everything the app's screen needs, as JSON. */
  fun snapshotJson(ctx: Context, now: Long): String {
    val plan = SchedulePlanPrefs.load(ctx)
    val o = JSONObject()
    o.put("on", plan != null)
    o.put("beatMs", prefs(ctx).getLong(K_BEAT, 0L))
    o.put("emergencyLimit", EMERGENCY_LIMIT)
    o.put("emergencyMs", EMERGENCY_MS)
    o.put("emergencyUsed", emergencyUsedToday(ctx, now))
    o.put("focusMsToday", focusMs(ctx, dayKey(now)))
    if (plan == null) { o.put("phase", "off"); return o.toString() }
    val st = ScheduleMode.evaluate(plan.blocks, now, java.util.TimeZone.getDefault(), plan.holidays)
    val left = st.phase == SchedulePhase.WORK && st.key == leftKey(ctx)
    val emergencyUntil = emergencyUntil(ctx)
    val emergencyOn = st.phase == SchedulePhase.WORK && emergencyUntil > now
    o.put("phase", when (st.phase) { SchedulePhase.WORK -> "work"; SchedulePhase.BREAK -> "break"; SchedulePhase.FREE -> "free" })
    o.put("title", st.title)
    o.put("startMs", st.startMs)
    o.put("endMs", st.untilMs)
    o.put("key", st.key)
    o.put("left", left)
    o.put("leftAtMs", if (left) leftAt(ctx) else 0L)
    o.put("emergencyUntilMs", if (emergencyOn) emergencyUntil else 0L)
    o.put("hasApps", plan.apps.isNotEmpty())
    o.put("blocking", st.phase == SchedulePhase.WORK && plan.apps.isNotEmpty() && !left && !emergencyOn)
    val n = st.next
    if (n != null) {
      o.put("nextTitle", n.title); o.put("nextStartMs", n.startMs); o.put("nextIsBreak", n.isBreak)
    }
    return o.toString()
  }
}
