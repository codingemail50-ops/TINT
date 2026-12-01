package expo.modules.tintappblocker

import android.content.Context

// Where the schedule plan is kept on the phone (see SchedulePlan.kt for the format).
internal object SchedulePlanPrefs {
  const val PREFS_NAME = "tint_schedule_blocking"
  private const val KEY_PLAN = "plan"

  fun load(context: Context): SchedulePlan? =
    try { SchedulePlanStore.parse(context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE).getString(KEY_PLAN, null)) } catch (e: Exception) { null }

  fun exists(context: Context): Boolean = load(context) != null

  /** Saves the plan; a blank or unusable one clears it. Returns true if a usable plan is now saved. */
  fun save(context: Context, json: String?): Boolean {
    val usable = SchedulePlanStore.parse(json) != null
    val edit = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE).edit()
    if (usable) edit.putString(KEY_PLAN, json) else edit.remove(KEY_PLAN)
    edit.apply()
    return usable
  }
}
