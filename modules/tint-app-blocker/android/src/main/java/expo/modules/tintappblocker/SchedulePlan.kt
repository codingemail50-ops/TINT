package expo.modules.tintappblocker

import org.json.JSONArray
import org.json.JSONObject

// The person's schedule as the blocking service needs it, saved on the phone so it
// keeps working with TINT closed and after a reboot. The app (JS) sends it as JSON
// every time the schedule, the days off or the chosen apps change:
//
//   { "apps": ["com.instagram.android", ...],
//     "holidays": [{ "id", "title", "startDate", "endDate" }],
//     "blocks": [{ "id", "title", "days": [0..6], "date": "YYYY-MM-DD"?, "startMin", "endMin",
//                  "kind": "work" | "break" | "sleep", "enabled": true, "skipDates": [...] }] }
//
// A plan with no enabled block is "no plan": the service does not need to run for it.
internal data class SchedulePlan(
  val blocks: List<ScheduleBlock>,
  val holidays: List<DateRange>,
  /** Android package names blocked while a Work block is on. */
  val apps: Set<String>,
  /** Each block's colour (by block id), so the Work / Break card matches the block. Missing = the usual look. */
  val colors: Map<String, Int> = emptyMap(),
)

internal object SchedulePlanStore {
  private const val MAX_BLOCKS = 3000

  private fun strings(a: JSONArray?): List<String> {
    val out = ArrayList<String>()
    if (a == null) return out
    for (i in 0 until a.length()) {
      val s = a.optString(i, "")
      if (s.isNotEmpty()) out.add(s)
    }
    return out
  }

  /** Reads the JSON; null for anything unreadable or with nothing to run. Never throws. */
  fun parse(json: String?): SchedulePlan? {
    if (json.isNullOrBlank()) return null
    return try {
      val root = JSONObject(json)
      val blocks = ArrayList<ScheduleBlock>()
      val colors = HashMap<String, Int>()
      val list = root.optJSONArray("blocks")
      if (list != null) {
        for (i in 0 until minOf(list.length(), MAX_BLOCKS)) {
          val o = list.optJSONObject(i) ?: continue
          val id = o.optString("id", "")
          val start = o.optInt("startMin", -1)
          val end = o.optInt("endMin", -1)
          if (id.isEmpty() || start !in 0..1439 || end !in 1..1440) continue
          val days = HashSet<Int>()
          val d = o.optJSONArray("days")
          if (d != null) for (k in 0 until d.length()) { val v = d.optInt(k, -1); if (v in 0..6) days.add(v) }
          val date = o.optString("date", "").takeIf { Regex("^\\d{4}-\\d{2}-\\d{2}$").matches(it) }
          val hex = o.optString("color", "")
          if (Regex("^#[0-9A-Fa-f]{6}$").matches(hex)) colors[id] = (0xFF000000L or hex.substring(1).toLong(16)).toInt()
          blocks.add(
            ScheduleBlock(
              id, o.optString("title", ""), days, date, start, end, emptySet(),
              o.optBoolean("enabled", true), strings(o.optJSONArray("skipDates")).toSet(),
              o.optString("kind", "work") == "break",
              o.optString("kind", "work") == "sleep",
            )
          )
        }
      }
      if (blocks.none { it.enabled }) return null
      val holidays = ArrayList<DateRange>()
      val h = root.optJSONArray("holidays")
      if (h != null) {
        for (i in 0 until h.length()) {
          val o = h.optJSONObject(i) ?: continue
          val s = o.optString("startDate", ""); val e = o.optString("endDate", "")
          if (s.isEmpty() || e.isEmpty()) continue
          holidays.add(DateRange(o.optString("id", "h$i"), o.optString("title", ""), s, e))
        }
      }
      SchedulePlan(blocks, holidays, strings(root.optJSONArray("apps")).toSet(), colors)
    } catch (e: Exception) {
      null
    }
  }
}
