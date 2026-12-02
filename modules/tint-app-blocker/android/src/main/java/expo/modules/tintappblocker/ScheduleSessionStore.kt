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
//   focus       time in which the chosen apps were really being blocked: the only time that counts. Kept per block
//               ("blockId@startMs", one entry per occurrence, which the app turns into one focus session each) and
//               per day (for the Now screen).
//   beat        the last time the blocking service said it was alive (for the health line in Settings).
//   gap         the last time the service had to be started again after the phone had stopped it (from the last
//               beat to the restart), so the app can tell the person "blocking was off, open TINT once".
internal object ScheduleSessionStore {
  const val EMERGENCY_LIMIT = 2
  const val EMERGENCY_MS = 5 * 60_000L
  private const val K_LEFT_KEY = "left_key"
  private const val K_LEFT_AT = "left_at"
  private const val K_LEFT_STAGE = "left_stage"
  private const val K_EMERG_UNTIL = "emerg_until"
  private const val K_EMERG_DAY = "emerg_day"
  private const val K_EMERG_USED = "emerg_used"
  private const val K_EMERG_KEY = "emerg_key"
  private const val K_BEAT = "beat_ms"
  private const val FOCUS_PREFIX = "focus_"
  private const val BLOCK_PREFIX = "fb_"
  private const val BLOCK_END_PREFIX = "fe_"
  private const val BLOCK_TITLE_PREFIX = "ft_"
  private const val K_SKIP_BREAK = "skip_break_key"
  private const val K_GAP_FROM = "gap_from"
  private const val K_GAP_TO = "gap_to"
  /** A restart this long after the last beat counts as "the phone stopped TINT". */
  const val GAP_MIN_MS = 5 * 60_000L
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

  /** "Get back to work": the rest of this Break ("id@startMs") counts as a Work block. */
  fun skippedBreakKey(ctx: Context): String = prefs(ctx).getString(K_SKIP_BREAK, "") ?: ""
  fun skipBreak(ctx: Context, key: String) { prefs(ctx).edit().putString(K_SKIP_BREAK, key).apply() }
  fun clearSkippedBreak(ctx: Context) { prefs(ctx).edit().remove(K_SKIP_BREAK).apply() }

  fun emergencyUntil(ctx: Context): Long = prefs(ctx).getLong(K_EMERG_UNTIL, 0L)
  /** The block ("id@startMs") the running emergency unblock was started in: it does not carry over into the next block. */
  fun emergencyKey(ctx: Context): String = prefs(ctx).getString(K_EMERG_KEY, "") ?: ""


  fun emergencyUsedToday(ctx: Context, now: Long): Int {
    val p = prefs(ctx)
    return if (p.getString(K_EMERG_DAY, "") == dayKey(now)) p.getInt(K_EMERG_USED, 0) else 0
  }

  /** Starts a 5 minute unblock if one is left today. Returns false when none is. */
  fun emergency(ctx: Context, now: Long, blockKey: String): Boolean {
    val used = emergencyUsedToday(ctx, now)
    if (used >= EMERGENCY_LIMIT) return false
    prefs(ctx).edit().putString(K_EMERG_DAY, dayKey(now)).putInt(K_EMERG_USED, used + 1).putLong(K_EMERG_UNTIL, now + EMERGENCY_MS)
      .putString(K_EMERG_KEY, blockKey).apply()
    return true
  }

  /** Adds [ms] of really-blocked time to today and to the block ([blockKey], "id@startMs", "" if unknown). */
  fun addFocus(ctx: Context, ms: Long, now: Long, blockKey: String = "", blockEndMs: Long = 0L, blockTitle: String = "") {
    if (ms <= 0L) return
    val p = prefs(ctx)
    val key = FOCUS_PREFIX + dayKey(now)
    val edit = p.edit().putLong(key, p.getLong(key, 0L) + ms)
    if (blockKey.isNotEmpty()) {
      edit.putLong(BLOCK_PREFIX + blockKey, p.getLong(BLOCK_PREFIX + blockKey, 0L) + ms)
      if (blockEndMs > 0L) edit.putLong(BLOCK_END_PREFIX + blockKey, blockEndMs)
      edit.putString(BLOCK_TITLE_PREFIX + blockKey, blockTitle)
    }
    val oldest = FOCUS_PREFIX + dayKey(now - FOCUS_KEEP_DAYS * 86_400_000L)
    val oldestStart = now - FOCUS_KEEP_DAYS * 86_400_000L
    for (k in p.all.keys) {
      if (k.startsWith(FOCUS_PREFIX) && k < oldest) edit.remove(k)
      for (pre in listOf(BLOCK_PREFIX, BLOCK_END_PREFIX, BLOCK_TITLE_PREFIX)) {
        if (k.startsWith(pre) && (startOf(k.substring(pre.length)) ?: 0L) < oldestStart) edit.remove(k)
      }
    }
    edit.apply()
  }

  /** The start time in "id@startMs", or null. */
  fun startOf(blockKey: String): Long? = blockKey.substringAfterLast('@', "").toLongOrNull()

  fun focusMs(ctx: Context, day: String): Long = prefs(ctx).getLong(FOCUS_PREFIX + day, 0L)

  /** {"yyyyMMdd": ms} for every day kept. */
  fun focusStatsJson(ctx: Context): String {
    val out = JSONObject()
    try {
      for ((k, v) in prefs(ctx).all) if (k.startsWith(FOCUS_PREFIX) && v is Long) out.put(k.substring(FOCUS_PREFIX.length), v)
    } catch (e: Exception) { }
    return out.toString()
  }

  /** {"id@startMs": {"ms": time counted in the block, "endMs": when the block ends, "title": its name}} for every block
   *  with counted time. The app adds each to the focus log while the block runs (no "did you do it?" since 2 Dec). */
  fun focusBlocksJson(ctx: Context): String {
    val out = JSONObject()
    try {
      val all = prefs(ctx).all
      for ((k, v) in all) {
        if (!k.startsWith(BLOCK_PREFIX) || v !is Long) continue
        val key = k.substring(BLOCK_PREFIX.length)
        out.put(key, JSONObject()
          .put("ms", v)
          .put("endMs", (all[BLOCK_END_PREFIX + key] as? Long) ?: 0L)
          .put("title", (all[BLOCK_TITLE_PREFIX + key] as? String) ?: ""))
      }
    } catch (e: Exception) { }
    return out.toString()
  }

  /** Forgets all counted time (signing out: it belongs to the account that earned it). */
  fun clearFocus(ctx: Context) {
    val p = prefs(ctx)
    val edit = p.edit()
    for (k in p.all.keys) {
      if (k.startsWith(FOCUS_PREFIX) || k.startsWith(BLOCK_PREFIX) || k.startsWith(BLOCK_END_PREFIX) || k.startsWith(BLOCK_TITLE_PREFIX)) edit.remove(k)
    }
    edit.apply()
  }

  fun beat(ctx: Context, now: Long) { prefs(ctx).edit().putLong(K_BEAT, now).apply() }
  fun resetBeat(ctx: Context) { prefs(ctx).edit().putLong(K_BEAT, 0L).remove(K_GAP_FROM).remove(K_GAP_TO).apply() }

  /** The blocking service has just been started. If the last beat is long ago, the phone had stopped it: remember from when to when.
   *  (A phone that is only asleep does not start the service again, so it never shows up here.) */
  fun noteServiceStart(ctx: Context, now: Long) {
    val p = prefs(ctx)
    val last = p.getLong(K_BEAT, 0L)
    if (last > 0L && now - last > GAP_MIN_MS) p.edit().putLong(K_GAP_FROM, last).putLong(K_GAP_TO, now).apply()
  }
  fun gapFrom(ctx: Context): Long = prefs(ctx).getLong(K_GAP_FROM, 0L)
  fun gapTo(ctx: Context): Long = prefs(ctx).getLong(K_GAP_TO, 0L)

  /** Everything the app's screen needs, as JSON. */
  fun snapshotJson(ctx: Context, now: Long, permitted: Boolean = true): String {
    val plan = SchedulePlanPrefs.load(ctx)
    val o = JSONObject()
    o.put("on", plan != null)
    o.put("beatMs", prefs(ctx).getLong(K_BEAT, 0L))
    o.put("gapFromMs", gapFrom(ctx))
    o.put("gapToMs", gapTo(ctx))
    o.put("emergencyLimit", EMERGENCY_LIMIT)
    o.put("emergencyMs", EMERGENCY_MS)
    o.put("emergencyUsed", emergencyUsedToday(ctx, now))
    o.put("focusMsToday", focusMs(ctx, dayKey(now)))
    if (plan == null) { o.put("phase", "off"); return o.toString() }
    val st = ScheduleMode.evaluate(plan.blocks, now, java.util.TimeZone.getDefault(), plan.holidays, skippedBreakKey(ctx))
    val left = st.phase == SchedulePhase.WORK && st.key == leftKey(ctx)
    val emergencyUntil = emergencyUntil(ctx)
    val emergencyOn = st.phase == SchedulePhase.WORK && emergencyUntil > now && emergencyKey(ctx) == st.key
    o.put("phase", when (st.phase) { SchedulePhase.WORK -> "work"; SchedulePhase.BREAK -> "break"; SchedulePhase.SLEEP -> "sleep"; SchedulePhase.FREE -> "free" })
    o.put("title", st.title)
    o.put("startMs", st.startMs)
    o.put("endMs", st.untilMs)
    o.put("key", st.key)
    o.put("left", left)
    o.put("leftAtMs", if (left) leftAt(ctx) else 0L)
    o.put("emergencyUntilMs", if (emergencyOn) emergencyUntil else 0L)
    o.put("hasApps", plan.apps.isNotEmpty())
    o.put("permitted", permitted)
    o.put("blocking", ((st.phase == SchedulePhase.WORK && !left && !emergencyOn) || st.phase == SchedulePhase.SLEEP) && plan.apps.isNotEmpty() && permitted)
    val n = st.next
    if (n != null) {
      o.put("nextTitle", n.title); o.put("nextStartMs", n.startMs); o.put("nextIsBreak", n.isBreak)
    }
    return o.toString()
  }
}
