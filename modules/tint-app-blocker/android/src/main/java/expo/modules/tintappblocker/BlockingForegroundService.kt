package expo.modules.tintappblocker

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.app.usage.UsageEvents
import android.app.usage.UsageStatsManager
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.BitmapShader
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.PixelFormat
import android.graphics.RectF
import android.graphics.Shader
import android.graphics.drawable.GradientDrawable
import android.media.AudioAttributes
import android.media.AudioFocusRequest
import android.media.AudioManager
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import android.os.SystemClock
import android.view.Gravity
import android.view.KeyEvent
import android.view.View
import android.view.WindowManager
import android.widget.Button
import android.widget.LinearLayout
import android.widget.RemoteViews
import android.widget.TextView
import androidx.core.app.NotificationCompat

// Exact pixel data for the bonfire's stage-3 flame (see
// pixelBonfireStages.ts) — ported once to a Node script and hardcoded here
// rather than re-deriving the mask math natively. Used to draw a real,
// full-color bitmap for the notification's large icon.
private data class FlameCell(val x: Int, val y: Int, val color: Int)

/**
 * V1 app-blocking engine. Deliberately minimal:
 *  - polls UsageStatsManager every POLL_INTERVAL_MS for the current
 *    foreground package (there is no push/callback API for this — polling
 *    recent usage events is the standard, Play-accepted approach)
 *  - shows a full-screen WindowManager overlay when a blocked package is
 *    in front, with a single "Return to TINT" action
 *  - stops itself the moment it's explicitly told to (ACTION_STOP, or its
 *    own endAtMs safety check firing) — deliberately does NOT stop just
 *    because TINT's own task was swiped from recents (stopWithTask="false"
 *    in the manifest): the user hasn't ended their session or taken a
 *    break, so blocking has to keep working with TINT fully closed.
 *
 * No AccessibilityService. Focus sessions have no persistence beyond their
 * own lifetime. A 7-day challenge ("challengeMode") is the one exception: its
 * config is saved so the service can come back after the OS kills it or the
 * phone reboots (see BootReceiver), and it runs until its endAtMs.
 */
class BlockingForegroundService : Service() {

  companion object {
    const val ACTION_START = "expo.modules.tintappblocker.action.START"
    const val ACTION_STOP = "expo.modules.tintappblocker.action.STOP"
    // The saved schedule plan changed (or was cleared): read it again. See SchedulePlan.kt.
    const val ACTION_SCHEDULE_SYNC = "expo.modules.tintappblocker.action.SCHEDULE_SYNC"
    // A focus session ended (finished, ended early, left). Unlike ACTION_STOP
    // this never ends a running 7 Day Lock In: it only drops the session's own
    // apps. See ChallengeGuard.
    const val ACTION_STOP_SESSION = "expo.modules.tintappblocker.action.STOP_SESSION"
    const val ACTION_SET_PAUSED = "expo.modules.tintappblocker.action.SET_PAUSED"
    // Tapped from the notification's own action buttons — these PendingIntents
    // target this same Service (the only component a notification action can
    // reliably reach), which forwards the tap to JS via actionListener below.
    const val ACTION_NOTIF_TOGGLE_PAUSE = "expo.modules.tintappblocker.action.NOTIF_TOGGLE_PAUSE"
    const val ACTION_NOTIF_END = "expo.modules.tintappblocker.action.NOTIF_END"
    // Fired by the notification's deleteIntent when the user swipes it away.
    // Android 14+ lets people dismiss a foreground-service notification even
    // though it is "ongoing"; during a running 7 Day Lock In it is put
    // straight back (see onStartCommand).
    const val ACTION_NOTIF_DISMISSED = "expo.modules.tintappblocker.action.NOTIF_DISMISSED"
    // Challenge mode: bring a persisted challenge back after a reboot / kill.
    const val ACTION_RESTORE = "expo.modules.tintappblocker.action.RESTORE"
    // Sent by the watchdog alarm (see Watchdog.kt) when the service is not running.
    const val ACTION_WATCHDOG = "expo.modules.tintappblocker.action.WATCHDOG"
    // Challenge mode: lift blocking for a fixed number of ms, then resume.
    const val ACTION_EMERGENCY_PAUSE = "expo.modules.tintappblocker.action.EMERGENCY_PAUSE"
    const val EXTRA_CHALLENGE = "expo.modules.tintappblocker.extra.CHALLENGE"
    const val EXTRA_PAUSE_MS = "expo.modules.tintappblocker.extra.PAUSE_MS"
    const val EXTRA_START_AT_MS = "expo.modules.tintappblocker.extra.START_AT_MS"
    private const val KEY_START_AT = "start_at_ms"
    private const val PREFS_NAME = "tint_challenge_blocking"
    private const val KEY_ACTIVE = "active"
    private const val KEY_PACKAGES = "packages"
    private const val KEY_END_AT = "end_at_ms"
    private const val KEY_TITLE = "title"
    private const val KEY_EMERGENCY_UNTIL = "emergency_until_ms"
    private const val NOTIFICATION_REFRESH_MS = 60_000L
    // A swiped-away challenge notification is re-posted at most this often, so
    // a misbehaving phone can never make it loop.
    private const val REPOST_MIN_GAP_MS = 1_000L
    private const val SAME_CHALLENGE_SLACK_MS = 10 * 60_000L
    // Separate file from the challenge config above: that one is wiped when a
    // challenge stops, but the per-day "blocked app opened" counts are what
    // the end-of-challenge report is built from, so they must outlive it.
    const val STATS_PREFS_NAME = "tint_challenge_stats"
    // The person's exam dates, saved by the app (JS) so the block screen can
    // say "UCEED in 83 days". Its own file, so ending a challenge never wipes it.
    const val EXAM_PREFS_NAME = "tint_exam_countdowns"
    const val STATS_KEY_PREFIX = "opens_"

    /** True if a schedule with at least one block is saved: the service then stays on all day. */
    fun hasSchedulePlan(context: Context): Boolean = SchedulePlanPrefs.exists(context)

    // Schedule mode: the notification asks for a fresh evaluation at least this often,
    // and the blocked-app check reuses one evaluation for this long (a block's start and
    // end are always honoured to the millisecond, see scheduleState()).
    private const val SCHEDULE_REEVALUATE_MS = 5_000L
    private const val SCHEDULE_NOTIFICATION_TICK_MS = 1_000L
    // After the person leaves a Work block: one reminder after 2 minutes, one more after 10, then quiet.
    private const val LEAVE_REMIND_FIRST_MS = 2 * 60_000L
    private const val LEAVE_REMIND_SECOND_MS = 10 * 60_000L
    private const val LEAVE_CHANNEL_ID = "tint_schedule_leave"
    private const val LEAVE_NOTIFICATION_ID = 8425
    // The schedule card's bar: this many small squares (collapsed / opened).
    private const val COMPACT_SEGMENTS = 12
    private const val BIG_SEGMENTS = 16

    /** True if a 7-day challenge is saved and hasn't ended yet. */
    fun hasActiveChallenge(context: Context): Boolean {
      val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
      return prefs.getBoolean(KEY_ACTIVE, false) &&
        prefs.getLong(KEY_END_AT, 0L) > System.currentTimeMillis()
    }
    const val EXTRA_PACKAGES = "expo.modules.tintappblocker.extra.PACKAGES"
    const val EXTRA_END_AT_MS = "expo.modules.tintappblocker.extra.END_AT_MS"
    const val EXTRA_TITLE = "expo.modules.tintappblocker.extra.TITLE"
    const val EXTRA_DURATION_MINS = "expo.modules.tintappblocker.extra.DURATION_MINS"
    const val EXTRA_PAUSED = "expo.modules.tintappblocker.extra.PAUSED"
    private const val CHANNEL_ID = "tint_focus_blocking"
    private const val NOTIFICATION_ID = 8421
    // Was 1500ms — a blocked app (YouTube, Instagram, ...) could sit fully
    // visible for up to that long before the overlay appeared, which read
    // as the block not working. UsageStatsManager.queryEvents over a short
    // 10s lookback is a cheap call, so polling this much more often is a
    // fine trade for the overlay actually feeling instant.
    // Was 300ms. A fast swipe into the recents switcher and straight back
    // into a blocked app could land inside the gap between two checks; at
    // 100ms that gap is a third the size. Going much lower buys little and
    // starts costing real battery, and Android doesn't guarantee a
    // background timer fires any tighter than this anyway.
    private const val POLL_INTERVAL_MS = 100L
    private const val LOOKBACK_MS = 10_000L
    private const val QUERY_OVERLAP_MS = 3_000L
    // After the phone ends and restarts the service, this much history is replayed
    // to rebuild which app is open. 30 minutes missed an app left open for longer.
    private const val CHALLENGE_REPLAY_MS = 2 * 60 * 60_000L
    // How long the overlay holds after a blocked app was last seen in front,
    // while what's in front now is the launcher/recents switcher or system
    // UI (see transitPackages). On gesture-nav phones the recents switcher
    // and the home screen are the same launcher app, so this can't tell
    // "flicked into recents and back" from "went home" -- it only holds
    // briefly, which covers the out-and-back swipe, then lets go if the
    // user really stayed on the home screen. Any other, real app in front
    // drops the overlay immediately, with no hold at all.
    private const val TRANSIT_HOLD_MS = 1_500L
    // After "Return to TINT", Android can keep reporting the blocked app in
    // front for a moment before TINT actually opens; without this, a 100ms
    // poll would throw the overlay straight back up in that gap. Ends early
    // the moment TINT itself is seen in front.
    private const val RETURN_TO_TINT_GRACE_MS = 1_000L

    // In-process only (no android:process split in the manifest, confirmed)
    // — a plain static callback is enough to hand a notification-button tap
    // to TintAppBlockerModule, which re-emits it as a JS event. Not for any
    // cross-process use; set by the module's OnCreate, read here.
    var actionListener: ((String) -> Unit)? = null

    // One picked at random each time the block overlay is shown (see
    // showOverlay()) — deliberately friendlier than a rigid "blocked"
    // notice, per the approved copy.
    private val BLOCK_SCREEN_LINES = listOf(
      "Stay locked in. You're making progress.",
      "You don't need this right now. Keep going.",
      "Keep going. You're closer than you think.",
      "The urge will pass. The progress stays.",
      "You didn't come this far to scroll now.",
      "You didn't come this far just to come this far."
    )

    // Exact pixel-cell data for the bonfire's stage-3 flame, cropped to its
    // bounding box (see pixelBonfireStages.ts / the Node port used to
    // generate this). Drawn once into a bitmap for the notification's large
    // icon so the notification carries the app's real pixel-art flame
    // instead of a generic icon.
    private const val FLAME_GRID_W = 27
    private const val FLAME_GRID_H = 14
    private val FLAME_CELLS: List<FlameCell> = listOf(
      FlameCell(8, 10, 0xFF5C5A56.toInt()),
      FlameCell(9, 10, 0xFF5C5A56.toInt()),
      FlameCell(10, 10, 0xFF5C5A56.toInt()),
      FlameCell(11, 10, 0xFFFF6A00.toInt()),
      FlameCell(12, 10, 0xFFFF6A00.toInt()),
      FlameCell(13, 10, 0xFFFF6A00.toInt()),
      FlameCell(14, 10, 0xFFFF6A00.toInt()),
      FlameCell(15, 10, 0xFFFF6A00.toInt()),
      FlameCell(16, 10, 0xFF5C5A56.toInt()),
      FlameCell(17, 10, 0xFF5C5A56.toInt()),
      FlameCell(18, 10, 0xFF5C5A56.toInt()),
      FlameCell(2, 11, 0xFF0A0908.toInt()),
      FlameCell(3, 11, 0xFF0A0908.toInt()),
      FlameCell(4, 11, 0xFF0A0908.toInt()),
      FlameCell(5, 11, 0xFF0A0908.toInt()),
      FlameCell(6, 11, 0xFF0A0908.toInt()),
      FlameCell(7, 11, 0xFF0A0908.toInt()),
      FlameCell(8, 11, 0xFF0A0908.toInt()),
      FlameCell(9, 11, 0xFF0A0908.toInt()),
      FlameCell(10, 11, 0xFF0A0908.toInt()),
      FlameCell(11, 11, 0xFF0A0908.toInt()),
      FlameCell(12, 11, 0xFF0A0908.toInt()),
      FlameCell(13, 11, 0xFF0A0908.toInt()),
      FlameCell(14, 11, 0xFF0A0908.toInt()),
      FlameCell(15, 11, 0xFF0A0908.toInt()),
      FlameCell(16, 11, 0xFF0A0908.toInt()),
      FlameCell(17, 11, 0xFF0A0908.toInt()),
      FlameCell(18, 11, 0xFF0A0908.toInt()),
      FlameCell(19, 11, 0xFF0A0908.toInt()),
      FlameCell(20, 11, 0xFF0A0908.toInt()),
      FlameCell(21, 11, 0xFF0A0908.toInt()),
      FlameCell(22, 11, 0xFF0A0908.toInt()),
      FlameCell(23, 11, 0xFF0A0908.toInt()),
      FlameCell(24, 11, 0xFF0A0908.toInt()),
      FlameCell(0, 12, 0xFF0A0908.toInt()),
      FlameCell(1, 12, 0xFF0A0908.toInt()),
      FlameCell(2, 12, 0xFF0A0908.toInt()),
      FlameCell(3, 12, 0xFF0A0908.toInt()),
      FlameCell(4, 12, 0xFF0A0908.toInt()),
      FlameCell(5, 12, 0xFF0A0908.toInt()),
      FlameCell(6, 12, 0xFF0A0908.toInt()),
      FlameCell(7, 12, 0xFF0A0908.toInt()),
      FlameCell(8, 12, 0xFF0A0908.toInt()),
      FlameCell(9, 12, 0xFF0A0908.toInt()),
      FlameCell(10, 12, 0xFF0A0908.toInt()),
      FlameCell(11, 12, 0xFF0A0908.toInt()),
      FlameCell(12, 12, 0xFF0A0908.toInt()),
      FlameCell(13, 12, 0xFF0A0908.toInt()),
      FlameCell(14, 12, 0xFF0A0908.toInt()),
      FlameCell(15, 12, 0xFF0A0908.toInt()),
      FlameCell(16, 12, 0xFF0A0908.toInt()),
      FlameCell(17, 12, 0xFF0A0908.toInt()),
      FlameCell(18, 12, 0xFF0A0908.toInt()),
      FlameCell(19, 12, 0xFF0A0908.toInt()),
      FlameCell(20, 12, 0xFF0A0908.toInt()),
      FlameCell(21, 12, 0xFF0A0908.toInt()),
      FlameCell(22, 12, 0xFF0A0908.toInt()),
      FlameCell(23, 12, 0xFF0A0908.toInt()),
      FlameCell(24, 12, 0xFF0A0908.toInt()),
      FlameCell(25, 12, 0xFF0A0908.toInt()),
      FlameCell(26, 12, 0xFF0A0908.toInt()),
      FlameCell(2, 13, 0xFF0A0908.toInt()),
      FlameCell(3, 13, 0xFF0A0908.toInt()),
      FlameCell(4, 13, 0xFF0A0908.toInt()),
      FlameCell(5, 13, 0xFF0A0908.toInt()),
      FlameCell(6, 13, 0xFF0A0908.toInt()),
      FlameCell(7, 13, 0xFF0A0908.toInt()),
      FlameCell(8, 13, 0xFF0A0908.toInt()),
      FlameCell(9, 13, 0xFF0A0908.toInt()),
      FlameCell(10, 13, 0xFF0A0908.toInt()),
      FlameCell(11, 13, 0xFF0A0908.toInt()),
      FlameCell(12, 13, 0xFF0A0908.toInt()),
      FlameCell(13, 13, 0xFF0A0908.toInt()),
      FlameCell(14, 13, 0xFF0A0908.toInt()),
      FlameCell(15, 13, 0xFF0A0908.toInt()),
      FlameCell(16, 13, 0xFF0A0908.toInt()),
      FlameCell(17, 13, 0xFF0A0908.toInt()),
      FlameCell(18, 13, 0xFF0A0908.toInt()),
      FlameCell(19, 13, 0xFF0A0908.toInt()),
      FlameCell(20, 13, 0xFF0A0908.toInt()),
      FlameCell(21, 13, 0xFF0A0908.toInt()),
      FlameCell(22, 13, 0xFF0A0908.toInt()),
      FlameCell(23, 13, 0xFF0A0908.toInt()),
      FlameCell(24, 13, 0xFF0A0908.toInt()),
      FlameCell(4, 8, 0xFF5C5A56.toInt()),
      FlameCell(5, 8, 0xFF5C5A56.toInt()),
      FlameCell(6, 8, 0xFF5C5A56.toInt()),
      FlameCell(4, 9, 0xFF5C5A56.toInt()),
      FlameCell(5, 9, 0xFF5C5A56.toInt()),
      FlameCell(6, 9, 0xFF5C5A56.toInt()),
      FlameCell(4, 10, 0xFF5C5A56.toInt()),
      FlameCell(5, 10, 0xFF5C5A56.toInt()),
      FlameCell(6, 10, 0xFF5C5A56.toInt()),
      FlameCell(3, 8, 0xFF3A3936.toInt()),
      FlameCell(4, 7, 0xFF3A3936.toInt()),
      FlameCell(3, 7, 0xFF3A3936.toInt()),
      FlameCell(5, 7, 0xFF3A3936.toInt()),
      FlameCell(3, 9, 0xFF3A3936.toInt()),
      FlameCell(6, 7, 0xFF3A3936.toInt()),
      FlameCell(7, 8, 0xFF3A3936.toInt()),
      FlameCell(7, 7, 0xFF3A3936.toInt()),
      FlameCell(7, 9, 0xFF3A3936.toInt()),
      FlameCell(3, 10, 0xFF3A3936.toInt()),
      FlameCell(7, 10, 0xFF3A3936.toInt()),
      FlameCell(8, 8, 0xFF5C5A56.toInt()),
      FlameCell(9, 8, 0xFFFFA352.toInt()),
      FlameCell(10, 8, 0xFFFFA352.toInt()),
      FlameCell(8, 9, 0xFF5C5A56.toInt()),
      FlameCell(9, 9, 0xFFFF6A00.toInt()),
      FlameCell(10, 9, 0xFFFFA352.toInt()),
      FlameCell(8, 7, 0xFFFF6A00.toInt()),
      FlameCell(9, 7, 0xFFFFA352.toInt()),
      FlameCell(10, 7, 0xFFFFA352.toInt()),
      FlameCell(11, 8, 0xFFFFA352.toInt()),
      FlameCell(11, 7, 0xFFFFD9B3.toInt()),
      FlameCell(11, 9, 0xFFFFA352.toInt()),
      FlameCell(16, 8, 0xFFFF6A00.toInt()),
      FlameCell(17, 8, 0xFFFF6A00.toInt()),
      FlameCell(18, 8, 0xFF5C5A56.toInt()),
      FlameCell(16, 9, 0xFFFF6A00.toInt()),
      FlameCell(17, 9, 0xFFFF6A00.toInt()),
      FlameCell(18, 9, 0xFF5C5A56.toInt()),
      FlameCell(15, 8, 0xFFFFA352.toInt()),
      FlameCell(16, 7, 0xFFFF6A00.toInt()),
      FlameCell(15, 7, 0xFFFFA352.toInt()),
      FlameCell(17, 7, 0xFFFF6A00.toInt()),
      FlameCell(15, 9, 0xFFFF6A00.toInt()),
      FlameCell(18, 7, 0xFFFF6A00.toInt()),
      FlameCell(19, 8, 0xFF3A3936.toInt()),
      FlameCell(19, 7, 0xFF3A3936.toInt()),
      FlameCell(19, 9, 0xFF3A3936.toInt()),
      FlameCell(19, 10, 0xFF3A3936.toInt()),
      FlameCell(20, 8, 0xFF5C5A56.toInt()),
      FlameCell(21, 8, 0xFF5C5A56.toInt()),
      FlameCell(22, 8, 0xFF5C5A56.toInt()),
      FlameCell(20, 9, 0xFF5C5A56.toInt()),
      FlameCell(21, 9, 0xFF5C5A56.toInt()),
      FlameCell(22, 9, 0xFF5C5A56.toInt()),
      FlameCell(20, 10, 0xFF5C5A56.toInt()),
      FlameCell(21, 10, 0xFF5C5A56.toInt()),
      FlameCell(22, 10, 0xFF5C5A56.toInt()),
      FlameCell(20, 7, 0xFF3A3936.toInt()),
      FlameCell(21, 7, 0xFF3A3936.toInt()),
      FlameCell(22, 7, 0xFF3A3936.toInt()),
      FlameCell(23, 8, 0xFF3A3936.toInt()),
      FlameCell(23, 7, 0xFF3A3936.toInt()),
      FlameCell(23, 9, 0xFF3A3936.toInt()),
      FlameCell(23, 10, 0xFF3A3936.toInt()),
      FlameCell(12, 1, 0xFFFF6A00.toInt()),
      FlameCell(12, 2, 0xFFFF6A00.toInt()),
      FlameCell(13, 2, 0xFFFF6A00.toInt()),
      FlameCell(11, 3, 0xFFFFA352.toInt()),
      FlameCell(12, 3, 0xFFFFA352.toInt()),
      FlameCell(13, 3, 0xFFFFA352.toInt()),
      FlameCell(11, 4, 0xFFFFA352.toInt()),
      FlameCell(12, 4, 0xFFFFA352.toInt()),
      FlameCell(13, 4, 0xFFFFA352.toInt()),
      FlameCell(14, 4, 0xFFFFA352.toInt()),
      FlameCell(15, 4, 0xFFFFA352.toInt()),
      FlameCell(9, 5, 0xFFFFA352.toInt()),
      FlameCell(10, 5, 0xFFFFA352.toInt()),
      FlameCell(11, 5, 0xFFFFD9B3.toInt()),
      FlameCell(12, 5, 0xFFFFD9B3.toInt()),
      FlameCell(13, 5, 0xFFFFD9B3.toInt()),
      FlameCell(14, 5, 0xFFFFA352.toInt()),
      FlameCell(15, 5, 0xFFFFA352.toInt()),
      FlameCell(16, 5, 0xFFFF6A00.toInt()),
      FlameCell(17, 5, 0xFFFF6A00.toInt()),
      FlameCell(9, 6, 0xFFFFA352.toInt()),
      FlameCell(10, 6, 0xFFFFA352.toInt()),
      FlameCell(11, 6, 0xFFFFD9B3.toInt()),
      FlameCell(12, 6, 0xFFFFD9B3.toInt()),
      FlameCell(13, 6, 0xFFFFD9B3.toInt()),
      FlameCell(14, 6, 0xFFFFA352.toInt()),
      FlameCell(15, 6, 0xFFFFA352.toInt()),
      FlameCell(16, 6, 0xFFFF6A00.toInt()),
      FlameCell(17, 6, 0xFFFF6A00.toInt()),
      FlameCell(12, 7, 0xFFFFD9B3.toInt()),
      FlameCell(13, 7, 0xFFFFD9B3.toInt()),
      FlameCell(14, 7, 0xFFFFA352.toInt()),
      FlameCell(12, 8, 0xFFFFA352.toInt()),
      FlameCell(13, 8, 0xFFFFA352.toInt()),
      FlameCell(14, 8, 0xFFFFA352.toInt()),
      FlameCell(12, 9, 0xFFFFA352.toInt()),
      FlameCell(13, 9, 0xFFFFA352.toInt()),
      FlameCell(14, 9, 0xFFFFA352.toInt()),
      FlameCell(11, 1, 0xFF2B0E00.toInt()),
      FlameCell(13, 1, 0xFF2B0E00.toInt()),
      FlameCell(12, 0, 0xFF2B0E00.toInt()),
      FlameCell(11, 0, 0xFF2B0E00.toInt()),
      FlameCell(13, 0, 0xFF2B0E00.toInt()),
      FlameCell(11, 2, 0xFF2B0E00.toInt()),
      FlameCell(14, 2, 0xFF2B0E00.toInt()),
      FlameCell(14, 1, 0xFF2B0E00.toInt()),
      FlameCell(14, 3, 0xFF2B0E00.toInt()),
      FlameCell(10, 3, 0xFF2B0E00.toInt()),
      FlameCell(10, 2, 0xFF2B0E00.toInt()),
      FlameCell(10, 4, 0xFF2B0E00.toInt()),
      FlameCell(15, 3, 0xFF2B0E00.toInt()),
      FlameCell(16, 4, 0xFF2B0E00.toInt()),
      FlameCell(16, 3, 0xFF2B0E00.toInt()),
      FlameCell(8, 5, 0xFF2B0E00.toInt()),
      FlameCell(9, 4, 0xFF2B0E00.toInt()),
      FlameCell(8, 4, 0xFF2B0E00.toInt()),
      FlameCell(8, 6, 0xFF2B0E00.toInt()),
      FlameCell(17, 4, 0xFF2B0E00.toInt()),
      FlameCell(18, 5, 0xFF2B0E00.toInt()),
      FlameCell(18, 4, 0xFF2B0E00.toInt()),
      FlameCell(18, 6, 0xFF2B0E00.toInt()),
      FlameCell(7, 6, 0xFF2B0E00.toInt()),
      FlameCell(19, 6, 0xFF2B0E00.toInt())
    )
  }

  private val handler = Handler(Looper.getMainLooper())
  private var blockedPackages: Set<String> = emptySet()
  // Schedule mode: the saved plan (see SchedulePlan.kt). Work blocks block
  // scheduleApps, Break blocks and free time block nothing. Runs next to a focus
  // session or a 7 Day Lock In (their apps are added on top) and alone otherwise.
  private var schedulePlan: SchedulePlan? = null
  private val scheduleOn: Boolean get() = schedulePlan != null
  private var scheduleStateCache: ScheduleState? = null
  private var scheduleStateAtMs = 0L
  private var scheduleChangeAtMs = 0L
  private var lastScheduleNotificationKey = ""
  private var lastScheduleTickMs = 0L
  // What the person did in the current Work block (see ScheduleSessionStore): left it, or a 5 minute unblock.
  private var schedLeftKey = ""
  private var schedEmergencyUntilMs = 0L
  private var schedEmergencyKey = ""
  private var focusPendingMs = 0L
  private var focusPendingKey = ""
  private var lastFocusTickMs = 0L
  private var lastBeatMs = 0L
  // True from the moment a focus session starts until it ends. The notification is the
  // session's while this (or a challenge) is true, and the schedule's otherwise.
  private var sessionRunning = false
  // Drives the notification's chronometer — 0 means "unknown," in which
  // case the notification falls back to a plain (non-counting) message.
  private var endAtMs: Long = 0L
  private var title: String = "Focus session active"
  private var durationMins: Int = 0
  // Purely a display flag — this service never re-derives session/pause
  // logic itself. JS remains the source of truth; this only reflects the
  // current state into the notification (icon/label/chronometer) and
  // forwards notification-button taps back to JS to act on.
  private var isPaused: Boolean = false
  // 7-day challenge: no pause button, "6d 23h" style countdown, persisted so
  // it survives kills/reboots. See the class comment.
  private var challengeMode: Boolean = false
  // Blocking is lifted until this time (the challenge's emergency button).
  private var emergencyUntilMs: Long = 0L
  // A solo challenge can be set to begin later: nothing is blocked before this.
  private var startAtMs: Long = 0L
  // A focus session started while a 7 Day Lock In is running adds its apps
  // here until the session's end. It never replaces the challenge's settings
  // above (apps, end time, mode). See ChallengeGuard.
  private var sessionExtraPackages: Set<String> = emptySet()
  private var sessionEndAtMs: Long = 0L
  private var lastNotificationRefreshMs: Long = 0L
  private var lastRepostMs: Long = 0L
  // Which blocked package the overlay being shown is for (challenge stats).
  private var overlayForPackage: String? = null
  private var overlayView: View? = null
  private var windowManager: WindowManager? = null
  private var ownPackageName: String = ""
  private var pollRunnable: Runnable? = null
  private val flameBitmap: Bitmap by lazy { buildFlameBitmap() }
  // When a blocked app was last confirmed in front — see TRANSIT_HOLD_MS.
  private var lastBlockedSeenAtMs = 0L
  // Remaining time frozen at the moment of pausing, shown as static text
  // in the notification while paused.
  private var pausedRemainingMs = 0L
  private val logoBitmap: Bitmap? by lazy { buildLogoBitmap() }
  // See RETURN_TO_TINT_GRACE_MS.
  private var returningToTintUntilMs = 0L
  // Launcher(s) — which on gesture-nav phones also host the recents
  // switcher — plus system UI (notification shade, older recents). Being
  // "in front" here right after a blocked app is treated as passing
  // through, not as leaving. Resolved once in onCreate().
  private var transitPackages: Set<String> = setOf("com.android.systemui")

  private var audioManager: AudioManager? = null
  private var audioFocusRequest: AudioFocusRequest? = null
  // No-op — TINT never plays anything itself. Holding audio focus is the
  // whole point: it's the sanctioned way to make a well-behaved app like
  // YouTube pause its own playback without needing any special permission.
  private val audioFocusChangeListener = AudioManager.OnAudioFocusChangeListener { }

  override fun onCreate() {
    super.onCreate()
    ownPackageName = packageName
    windowManager = getSystemService(Context.WINDOW_SERVICE) as? WindowManager
    audioManager = getSystemService(Context.AUDIO_SERVICE) as? AudioManager
    transitPackages = transitPackages + resolveLauncherPackages()
    loadSchedulePlan()
  }

  private fun loadSchedulePlan() {
    schedulePlan = SchedulePlanPrefs.load(this)
    schedLeftKey = ScheduleSessionStore.leftKey(this)
    schedEmergencyUntilMs = ScheduleSessionStore.emergencyUntil(this)
    schedEmergencyKey = ScheduleSessionStore.emergencyKey(this)
    if (schedLeftKey.isEmpty()) cancelLeaveNotice()
    scheduleStateCache = null
    scheduleStateAtMs = 0L
    lastScheduleNotificationKey = ""
  }

  /** What the schedule says right now. One evaluation is reused until a block starts or ends
   *  (to the millisecond) or SCHEDULE_REEVALUATE_MS passed. Null when there is no schedule. */
  private fun scheduleState(now: Long): ScheduleState? {
    val plan = schedulePlan ?: return null
    val cached = scheduleStateCache
    if (cached != null && now < scheduleChangeAtMs && now >= scheduleStateAtMs && now - scheduleStateAtMs < SCHEDULE_REEVALUATE_MS) return cached
    val st = try {
      ScheduleMode.evaluate(plan.blocks, now, java.util.TimeZone.getDefault(), plan.holidays)
    } catch (e: Exception) {
      return cached
    }
    scheduleStateCache = st
    scheduleStateAtMs = now
    var change = Long.MAX_VALUE
    if (st.untilMs > now) change = minOf(change, st.untilMs)
    val nextStart = st.next?.startMs ?: 0L
    if (nextStart > now) change = minOf(change, nextStart)
    scheduleChangeAtMs = change
    return st
  }

  /** True while the chosen apps are really being blocked by the schedule: a Work block is on, apps were
   *  picked, and the person has not left the session or used an emergency unblock. */
  private fun scheduleIsBlocking(now: Long, st: ScheduleState?): Boolean {
    val plan = schedulePlan ?: return false
    val state = st ?: return false
    val emergencyOn = now < schedEmergencyUntilMs && state.key == schedEmergencyKey
    return state.phase == SchedulePhase.WORK && plan.apps.isNotEmpty() && state.key != schedLeftKey && !emergencyOn
  }

  /** The apps the schedule blocks right now: the chosen apps while it is really blocking, none otherwise. */
  private fun scheduleBlockedNow(now: Long): Set<String> {
    val plan = schedulePlan ?: return emptySet()
    return if (scheduleIsBlocking(now, scheduleState(now))) plan.apps else emptySet()
  }

  private fun flushFocus(now: Long) {
    if (focusPendingMs > 0L) {
      ScheduleSessionStore.addFocus(this, focusPendingMs, now, focusPendingKey)
      focusPendingMs = 0L
    }
  }

  // Once a second while a schedule is saved: heartbeat, forget a "left" that belongs to an earlier block,
  // count the minutes that really were blocked, and remind the person who left a session.
  private fun scheduleTick(now: Long) {
    val st = scheduleState(now) ?: return
    if (now - lastBeatMs >= 60_000L) {
      lastBeatMs = now
      ScheduleSessionStore.beat(this, now)
    }
    if (schedLeftKey.isNotEmpty() && st.key != schedLeftKey) {
      ScheduleSessionStore.resume(this)
      schedLeftKey = ""
      schedEmergencyUntilMs = 0L
      cancelLeaveNotice()
    }
    // Time only counts while blocking can really happen: without Usage access and "display over other apps" nothing is covered.
    val blocking = scheduleIsBlocking(now, st) && blockingPermitted(this)
    // Time counts towards the block it was earned in: save what is pending before the block changes.
    if (blocking && focusPendingKey != st.key) { flushFocus(now); focusPendingKey = st.key }
    if (blocking && lastFocusTickMs > 0L) focusPendingMs += (now - lastFocusTickMs).coerceIn(0L, 3_000L)
    lastFocusTickMs = now
    if (focusPendingMs >= 15_000L || (!blocking && focusPendingMs > 0L)) flushFocus(now)
    if (st.phase == SchedulePhase.WORK && schedLeftKey.isNotEmpty() && schedLeftKey == st.key) {
      val away = now - ScheduleSessionStore.leftAt(this)
      val stage = ScheduleSessionStore.leftStage(this)
      if (stage < 1 && away >= LEAVE_REMIND_FIRST_MS) {
        ScheduleSessionStore.setLeftStage(this, 1)
        val (t, b) = AlertLines.leftSession(st.key + "|1", 1, ScheduleMode.leftText(st.untilMs - now))
        postLeaveNotice(t, b)
      } else if (stage < 2 && away >= LEAVE_REMIND_SECOND_MS) {
        ScheduleSessionStore.setLeftStage(this, 2)
        val (t, b) = AlertLines.leftSession(st.key + "|2", 2, ScheduleMode.leftText(st.untilMs - now))
        postLeaveNotice(t, b)
      }
    }
  }

  private fun postLeaveNotice(title: String, text: String) {
    try {
      val manager = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && manager.getNotificationChannel(LEAVE_CHANNEL_ID) == null) {
        val channel = NotificationChannel(LEAVE_CHANNEL_ID, "Session reminders", NotificationManager.IMPORTANCE_DEFAULT)
        channel.description = "A reminder when you leave a Work block in the middle."
        channel.setShowBadge(false)
        manager.createNotificationChannel(channel)
      }
      val launchIntent = packageManager.getLaunchIntentForPackage(ownPackageName)
      val contentIntent = launchIntent?.let {
        PendingIntent.getActivity(this, 3, it, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
      }
      manager.notify(
        LEAVE_NOTIFICATION_ID,
        NotificationCompat.Builder(this, LEAVE_CHANNEL_ID)
          .setContentTitle(title)
          .setContentText(text)
          .setSmallIcon(R.drawable.ic_stat_tint)
          .setColor(0xFFF45F01.toInt())
          .setAutoCancel(true)
          .setOnlyAlertOnce(true)
          .setContentIntent(contentIntent)
          .build()
      )
    } catch (e: Exception) { }
  }

  private fun cancelLeaveNotice() {
    try { (getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager)?.cancel(LEAVE_NOTIFICATION_ID) } catch (e: Exception) { }
  }

  // Service starts with nothing but the schedule: no session, no challenge.
  private fun startScheduleOnly(): Int {
    blockedPackages = emptySet()
    sessionExtraPackages = emptySet()
    sessionEndAtMs = 0L
    endAtMs = 0L
    isPaused = false
    challengeMode = false
    sessionRunning = false
    startAtMs = 0L
    emergencyUntilMs = 0L
    scheduleStateCache = null
    try {
      startForeground(NOTIFICATION_ID, buildNotification())
    } catch (e: Exception) {
      // The phone refused the foreground start (battery rules). The watchdog tries again in a minute.
      Watchdog.schedule(this, 60_000L)
      Watchdog.showStoppedNotice(this)
      stopSelf()
      return START_NOT_STICKY
    }
    Watchdog.clearStoppedNotice(this)
    Watchdog.schedule(this)
    startPolling()
    return START_STICKY
  }

  // Every installed home-screen app (needs the HOME-intent <queries> entry
  // in this module's manifest to be visible on Android 11+). Failure just
  // leaves system UI as the only transit package — blocking still works,
  // only the recents-switcher hold is lost.
  private fun resolveLauncherPackages(): Set<String> {
    return try {
      val homeIntent = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_HOME)
      packageManager.queryIntentActivities(homeIntent, 0)
        .mapNotNull { it.activityInfo?.packageName }
        .filter { it != ownPackageName }
        .toSet()
    } catch (e: Exception) {
      emptySet()
    }
  }

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    when (intent?.action) {
      ACTION_STOP -> {
        // Ends a focus session or a challenge. With a schedule saved the service goes on
        // with just the schedule (stopBlockingAndSelf says whether it really stopped).
        return if (stopBlockingAndSelf()) START_NOT_STICKY else START_STICKY
      }
      // The app saved a new schedule plan (or cleared it).
      ACTION_SCHEDULE_SYNC -> {
        loadSchedulePlan()
        if (pollRunnable != null) {
          if (!scheduleOn && !challengeMode && !sessionRunning) {
            stopBlockingAndSelf()
            return START_NOT_STICKY
          }
          // The overlay is left alone: the next check (100 ms) decides whether it should still be up. Removing it here
          // let a blocked app show for a moment whenever the app sent the plan again (every schedule edit and sync).
          try { startForeground(NOTIFICATION_ID, buildNotification()) } catch (e: Exception) { }
          return START_STICKY
        }
        // Not running: fall through to the restore logic below (a saved challenge comes back too).
      }
      // A focus session ended. A running 7 Day Lock In carries on untouched:
      // only the session's own extra apps are dropped. With no challenge this
      // is the same as ACTION_STOP.
      ACTION_STOP_SESSION -> {
        sessionExtraPackages = emptySet()
        sessionEndAtMs = 0L
        if (challengeMode && endAtMs > System.currentTimeMillis()) return START_STICKY
        if (!hasActiveChallenge(this)) {
          return if (stopBlockingAndSelf()) START_NOT_STICKY else START_STICKY
        }
        // A challenge is saved but this service instance is not running it
        // (Android restarted the service): fall through and bring it back
        // below, instead of stopping.
      }
      // JS-driven pause/resume (from togglePause()) — just refresh what the
      // notification shows, nothing about polling/blocking changes.
      ACTION_SET_PAUSED -> {
        // A focus session pausing or resuming must never rewrite a running
        // challenge's end time (that used to stop the challenge early).
        if (challengeMode || !sessionRunning) return START_STICKY
        isPaused = intent?.getBooleanExtra(EXTRA_PAUSED, false) ?: false
        endAtMs = intent?.getLongExtra(EXTRA_END_AT_MS, endAtMs) ?: endAtMs
        if (isPaused) pausedRemainingMs = (endAtMs - System.currentTimeMillis()).coerceAtLeast(0L)
        updateNotification()
        return START_STICKY
      }
      // User tapped Pause/Resume ON the notification itself. Flip the local
      // display flag immediately (so the notification reacts with no visible
      // lag) and forward the tap to JS, which drives the actual session
      // pause logic and will confirm back via ACTION_SET_PAUSED.
      ACTION_NOTIF_TOGGLE_PAUSE -> {
        // The challenge and schedule notifications have no pause button; ignore a stale tap.
        if (challengeMode || !sessionRunning) return START_STICKY
        isPaused = !isPaused
        val nowMs = System.currentTimeMillis()
        if (isPaused) {
          pausedRemainingMs = (endAtMs - nowMs).coerceAtLeast(0L)
        } else {
          // Resume from where it was paused until JS confirms the real
          // end time via ACTION_SET_PAUSED a moment later.
          endAtMs = nowMs + pausedRemainingMs
        }
        updateNotification()
        actionListener?.invoke(if (isPaused) "pause" else "resume")
        return START_STICKY
      }
      // User tapped End on the notification — forward to JS (which runs its
      // normal end-session flow) and tear down the service/notification
      // right away rather than waiting on the JS round trip.
      // Challenge emergency button: stop blocking for a fixed window, then
      // the normal polling picks blocking back up on its own.
      // The watchdog alarm found the service not running (or is just checking).
      // Already running a challenge: nothing to do. Otherwise fall through and
      // bring the saved challenge back, exactly like a restart after a reboot.
      ACTION_WATCHDOG -> {
        if ((challengeMode || scheduleOn) && pollRunnable != null) return START_STICKY
      }
      ACTION_EMERGENCY_PAUSE -> {
        val ms = intent?.getLongExtra(EXTRA_PAUSE_MS, 0L) ?: 0L
        emergencyUntilMs = System.currentTimeMillis() + ms
        getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE).edit()
          .putLong(KEY_EMERGENCY_UNTIL, emergencyUntilMs).apply()
        removeOverlay()
        return START_STICKY
      }
      ACTION_NOTIF_END -> {
        // Only a focus session's notification has an End button. A running
        // challenge is never ended from here.
        if (challengeMode || !sessionRunning) return START_STICKY
        actionListener?.invoke("end")
        return if (stopBlockingAndSelf()) START_NOT_STICKY else START_STICKY
      }
      // The user swiped the notification away. Only a running 7 Day Lock In
      // brings it back, and never more than once a second. If this arrived at
      // a service that is not running a challenge (a stale notification),
      // there is nothing to show: stop again right away.
      ACTION_NOTIF_DISMISSED -> {
        // A running challenge and the schedule's always-on notification come back;
        // anything else is a stale notification with nothing to show.
        if (!challengeMode && !scheduleOn) {
          stopSelf()
          return START_NOT_STICKY
        }
        val nowMs = System.currentTimeMillis()
        if (nowMs - lastRepostMs >= REPOST_MIN_GAP_MS) {
          lastRepostMs = nowMs
          try {
            startForeground(NOTIFICATION_ID, buildNotification())
          } catch (e: Exception) {
            // Foreground promotion refused (OEM battery rules): the 60-second
            // refresh below still re-posts it.
          }
        }
        return START_STICKY
      }
    }

    // A focus session starting while a 7 Day Lock In is running: the challenge
    // keeps its apps, end time and mode, and the session only adds its own
    // apps on top until its end (see ChallengeGuard). This used to replace the
    // challenge's settings, and the challenge stopped blocking for good once
    // the session ended.
    if (ChallengeGuard.isSessionStart(
        intent != null, intent?.action, intent?.getBooleanExtra(EXTRA_CHALLENGE, false) ?: false, ACTION_START
      ) && hasActiveChallenge(this)
    ) {
      if (!challengeMode) loadPersistedChallenge()
      sessionExtraPackages = (intent?.getStringArrayListExtra(EXTRA_PACKAGES) ?: arrayListOf()).toSet()
      sessionEndAtMs = intent?.getLongExtra(EXTRA_END_AT_MS, 0L) ?: 0L
      try {
        startForeground(NOTIFICATION_ID, buildNotification())
      } catch (e: Exception) {
        // Same fail-safe as a normal start. The saved challenge is left in
        // place, so the next app open or reboot brings it back.
        stopSelf()
        return START_NOT_STICKY
      }
      startPolling()
      return START_STICKY
    }

    tracker.clear()
    lastQueryEndMs = 0L
    lastBlockedSeenAtMs = 0L
    // After a reboot (BootReceiver) or an OS kill + restart (null intent),
    // bring a saved challenge back. Nothing saved and an explicit RESTORE
    // means there's nothing to do. A null intent with nothing saved falls
    // through to the old behavior, unchanged.
    // ACTION_STOP_SESSION reaches here only when a challenge is saved but this
    // service instance is not running it.
    val restoring = intent == null || intent.action == ACTION_RESTORE || intent.action == ACTION_STOP_SESSION ||
      intent.action == ACTION_WATCHDOG || intent.action == ACTION_SCHEDULE_SYNC
    val restored = restoring && loadPersistedChallenge()
    // No challenge to bring back, but a schedule is saved: run with just the schedule.
    if (!restored && restoring && scheduleOn) return startScheduleOnly()
    if ((intent?.action == ACTION_RESTORE || intent?.action == ACTION_STOP_SESSION || intent?.action == ACTION_WATCHDOG ||
        intent?.action == ACTION_SCHEDULE_SYNC) && !restored
    ) {
      // Started with startForegroundService (BootReceiver), so Android
      // requires startForeground before stopping, or it crashes the app.
      try {
        startForeground(NOTIFICATION_ID, buildNotification())
        @Suppress("DEPRECATION")
        stopForeground(true)
      } catch (e: Exception) {
      }
      stopSelf()
      return START_NOT_STICKY
    }
    if (!restored) {
      val packages = intent?.getStringArrayListExtra(EXTRA_PACKAGES) ?: arrayListOf()
      blockedPackages = packages.toSet()
      endAtMs = intent?.getLongExtra(EXTRA_END_AT_MS, 0L) ?: 0L
      title = intent?.getStringExtra(EXTRA_TITLE)?.takeIf { it.isNotBlank() } ?: "Focus session active"
      durationMins = intent?.getIntExtra(EXTRA_DURATION_MINS, 0) ?: 0
      isPaused = false
      challengeMode = intent?.getBooleanExtra(EXTRA_CHALLENGE, false) ?: false
      sessionRunning = !challengeMode
      startAtMs = if (challengeMode) (intent?.getLongExtra(EXTRA_START_AT_MS, 0L) ?: 0L) else 0L
      // Re-arming the same challenge (TINT calls this on every open) must
      // not cancel an emergency window that's still running.
      val prefs = getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
      // Same challenge = same end time, give or take the app's clock
      // correction (a few seconds), so allow some slack.
      emergencyUntilMs = if (challengeMode && prefs.getBoolean(KEY_ACTIVE, false) &&
        Math.abs(prefs.getLong(KEY_END_AT, 0L) - endAtMs) < SAME_CHALLENGE_SLACK_MS
      ) prefs.getLong(KEY_EMERGENCY_UNTIL, 0L) else 0L
      if (challengeMode) persistChallenge()
    }
    try {
      startForeground(NOTIFICATION_ID, buildNotification())
    } catch (e: Exception) {
      // Foreground promotion can fail on some OEMs under battery-saver
      // restrictions — fail safe rather than crash the host app. A running
      // Lock In must not stay dead for good because of one refusal: the
      // watchdog tries again in a minute and the person is told meanwhile.
      if (hasActiveChallenge(this) || scheduleOn) {
        Watchdog.schedule(this, 60_000L)
        Watchdog.showStoppedNotice(this)
      }
      stopSelf()
      return START_NOT_STICKY
    }
    if (challengeMode || scheduleOn) {
      // Running again: the "blocking is off" notice no longer applies, and the
      // watchdog keeps checking in case the phone ends the service again.
      Watchdog.clearStoppedNotice(this)
      Watchdog.schedule(this)
    }
    startPolling()
    return START_STICKY
  }

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onDestroy() {
    flushFocus(System.currentTimeMillis())
    stopPolling()
    removeOverlay()
    // Ended by Android or the phone's battery manager while a Lock In is still
    // running (an explicit stop clears the saved Lock In first, so this is
    // skipped then): ask the watchdog to bring it back in a few seconds.
    if (hasActiveChallenge(this) || hasSchedulePlan(this)) Watchdog.schedule(this, 5_000L)
    super.onDestroy()
  }

  // Some phones end the service together with TINT's task when it is swiped
  // away. This only asks the watchdog to restart it soon; it deliberately does
  // NOT touch the overlay (see the note below).
  override fun onTaskRemoved(rootIntent: Intent?) {
    if (hasActiveChallenge(this) || hasSchedulePlan(this)) Watchdog.schedule(this, 3_000L)
    super.onTaskRemoved(rootIntent)
  }

  // onTaskRemoved above must never call removeOverlay(). It used to call removeOverlay()
  // as a "belt-and-braces" cleanup, back when stopWithTask="true" meant the
  // whole service died with TINT's task anyway. Now that the service is
  // meant to keep blocking after TINT itself is swiped from recents (see
  // the class doc), clearing the overlay here would do exactly the opposite
  // of that — it'd expose whatever blocked app the overlay was covering the
  // moment the user swiped TINT away, which is the bypass this exists to
  // prevent. The overlay is only ever removed by checkForegroundApp() (the
  // blocked app is no longer in front) or stopBlockingAndSelf() (the session
  // actually ended).

  private fun buildNotification(): Notification {
    if (!challengeMode && !sessionRunning && scheduleOn) return buildScheduleNotification()
    val manager = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      if (manager.getNotificationChannel(CHANNEL_ID) == null) {
        val channel = NotificationChannel(
          CHANNEL_ID, "App blocking", NotificationManager.IMPORTANCE_LOW
        )
        channel.description = "Shown while TINT is blocking the apps you chose, during a focus session or a 7 Day Lock In."
        channel.setShowBadge(false)
        manager.createNotificationChannel(channel)
      }
    }

    val launchIntent = packageManager.getLaunchIntentForPackage(ownPackageName)
    val contentIntent = launchIntent?.let {
      PendingIntent.getActivity(
        this, 0, it,
        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
      )
    }

    val togglePauseIntent = Intent(this, BlockingForegroundService::class.java).apply {
      action = ACTION_NOTIF_TOGGLE_PAUSE
    }
    val togglePausePendingIntent = PendingIntent.getService(
      this, 1, togglePauseIntent,
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
    )

    val headline = notificationHeadline()
    val detail = notificationDetail()

    // Custom layout (see notification_focus.xml) instead of the default
    // template's plain text -- that read as a generic system notice (light
    // card, plain black text) rather than Tint's own thing.
    // DecoratedCustomViewStyle keeps the OS chrome (small icon, app name,
    // timestamp) and lets this content area have its own dark background.
    // Two versions: a compact one (title + countdown) and an expanded one that
    // also carries the line explaining what the service is doing.
    fun buildViews(layoutRes: Int, withBody: Boolean): RemoteViews {
      val views = RemoteViews(packageName, layoutRes)
      views.setImageViewBitmap(R.id.notif_flame_icon, logoBitmap ?: flameBitmap)
      views.setTextViewText(R.id.notif_title, headline)
      if (withBody) views.setTextViewText(R.id.notif_body, detail)
      views.setImageViewResource(
        R.id.notif_toggle,
        if (isPaused) android.R.drawable.ic_media_play else android.R.drawable.ic_media_pause
      )
      views.setInt(R.id.notif_toggle, "setColorFilter", 0xFFFFFFFF.toInt())
      views.setOnClickPendingIntent(R.id.notif_toggle, togglePausePendingIntent)
      // A challenge can't be paused from the notification.
      if (challengeMode) views.setViewVisibility(R.id.notif_toggle, View.GONE)

      // Chronometer is elapsedRealtime-based (SystemClock.elapsedRealtime()),
      // not wall-clock epoch millis -- endAtMs is epoch millis (it's compared
      // against System.currentTimeMillis() elsewhere for the actual block
      // logic), so it has to be converted to an elapsedRealtime reference
      // point here or the countdown would show the wrong time entirely.
      if (challengeMode) {
        views.setTextViewText(R.id.notif_timer, formatChallengeTimeLeft())
      } else if (!isPaused && endAtMs > 0L) {
        val base = SystemClock.elapsedRealtime() + (endAtMs - System.currentTimeMillis())
        views.setChronometer(R.id.notif_timer, base, null, true)
        views.setChronometerCountDown(R.id.notif_timer, true)
      } else if (isPaused) {
        val totalSec = pausedRemainingMs / 1000
        // Stop any ticking from a previous update before writing static text.
        views.setChronometer(R.id.notif_timer, SystemClock.elapsedRealtime(), null, false)
        views.setTextViewText(R.id.notif_timer, String.format("%02d:%02d", totalSec / 60, totalSec % 60))
      } else {
        // Chronometer extends TextView, so this just overwrites its displayed
        // text with a static label -- safe because setChronometer (and the
        // start() call it makes internally) is only invoked in the branch
        // above, never here, so nothing is ticking to overwrite on the next
        // tick (endAtMs itself isn't adjusted on pause -- a pre-existing,
        // accepted gap).
        views.setTextViewText(R.id.notif_timer, "")
      }
      return views
    }
    val views = buildViews(R.layout.notification_focus, false)
    val bigViews = buildViews(R.layout.notification_focus_big, true)

    // Told when the user swipes the notification away (see
    // ACTION_NOTIF_DISMISSED). Only used for a challenge.
    val dismissedIntent = Intent(this, BlockingForegroundService::class.java).apply {
      action = ACTION_NOTIF_DISMISSED
    }
    val dismissedPendingIntent = PendingIntent.getService(
      this, 2, dismissedIntent,
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
    )

    // Pause/resume lives inside the custom layout (notif_toggle), so no
    // addAction buttons. Low importance on purpose: it sits quietly in the
    // tray with no sound, but still shows its icon in the status bar.
    val builder = NotificationCompat.Builder(this, CHANNEL_ID)
      .setContentTitle(headline)
      .setContentText(detail)
      .setSmallIcon(R.drawable.ic_stat_tint)
      .setColor(0xFFF45F01.toInt())
      .setOngoing(true)
      .setOnlyAlertOnce(true)
      .setContentIntent(contentIntent)
      .setPriority(NotificationCompat.PRIORITY_LOW)
      .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
      .setCustomContentView(views)
      .setCustomBigContentView(bigViews)
      .setStyle(NotificationCompat.DecoratedCustomViewStyle())
    if (challengeMode || scheduleOn) builder.setDeleteIntent(dismissedPendingIntent)

    return builder.build()
  }

  // ── the schedule's always-on notification ──
  // One quiet card all day, in the look of the design the owner chose: the block's name in big bold
  // letters on the left, the time left on the right, and a bar of small squares under it that empties as
  // the block runs out. Android draws the strip above it (flame, "TINT", expand arrow) itself.
  //   Work black, Break white, free time light, and orange when the person is out of the session or
  //   has an emergency unblock running. Colours: see CardLook.
  private fun clockText(ms: Long): String = android.text.format.DateFormat.getTimeFormat(this).format(java.util.Date(ms))

  private enum class CardLook(val bg: Int, val fg: Int) {
    WORK(0xFF000000.toInt(), 0xFFFFFFFF.toInt()),
    BREAK(0xFFFFFFFF.toInt(), 0xFF000000.toInt()),
    FREE(0xFFEDEBE6.toInt(), 0xFF000000.toInt()),
    ALERT(0xFFFF6A00.toInt(), 0xFF000000.toInt()),
  }

  private data class ScheduleCard(
    val look: CardLook,
    val title: String,
    /** The chronometer counts down to this moment (0 = show [staticTime] instead). */
    val countdownToMs: Long,
    val staticTime: String,
    /** How much of the bar is still lit, 0..1, or -1 for no bar. */
    val fraction: Float,
  )

  private fun remainingFraction(startMs: Long, endMs: Long, now: Long): Float =
    if (endMs <= startMs) 0f else ((endMs - now).toFloat() / (endMs - startMs).toFloat()).coerceIn(0f, 1f)

  private fun litSegments(fraction: Float, total: Int): Int =
    if (fraction <= 0f) 0 else Math.ceil((fraction * total).toDouble()).toInt().coerceIn(0, total)

  private fun scheduleCard(now: Long): ScheduleCard {
    val st = scheduleState(now) ?: return ScheduleCard(CardLook.FREE, "TINT", 0L, "", -1f)
    val name = st.title.trim()
    return when (st.phase) {
      SchedulePhase.WORK -> when {
        schedLeftKey.isNotEmpty() && schedLeftKey == st.key ->
          ScheduleCard(CardLook.ALERT, "Out of session", st.untilMs, "", remainingFraction(st.startMs, st.untilMs, now))
        now < schedEmergencyUntilMs && st.key == schedEmergencyKey ->
          ScheduleCard(CardLook.ALERT, "Unblocked", schedEmergencyUntilMs, "",
            ((schedEmergencyUntilMs - now).toFloat() / ScheduleSessionStore.EMERGENCY_MS.toFloat()).coerceIn(0f, 1f))
        else -> ScheduleCard(CardLook.WORK, name.ifBlank { "Work" }, st.untilMs, "", remainingFraction(st.startMs, st.untilMs, now))
      }
      SchedulePhase.BREAK ->
        ScheduleCard(CardLook.BREAK, name.ifBlank { "Break" }, st.untilMs, "", remainingFraction(st.startMs, st.untilMs, now))
      SchedulePhase.FREE -> {
        val next = st.next
        ScheduleCard(CardLook.FREE, "Free time", 0L, if (next != null) "Next ${clockText(next.startMs)}" else "No blocks", -1f)
      }
    }
  }

  // Changes when what the card shows changes. The countdown ticks by itself, so only the title, the look,
  // the moment it counts down to and the lit squares matter.
  private fun cardKey(c: ScheduleCard): String =
    "${c.look.name}|${c.title}|${c.countdownToMs}|${c.staticTime}|${litSegments(c.fraction, COMPACT_SEGMENTS)}|${litSegments(c.fraction, BIG_SEGMENTS)}"

  private fun refreshScheduleNotification() {
    val key = cardKey(scheduleCard(System.currentTimeMillis()))
    if (key == lastScheduleNotificationKey) return
    lastScheduleNotificationKey = key
    updateNotification()
  }

  // A row of small squares, the first [lit] in [on], the rest in [off].
  private fun segmentBar(lit: Int, total: Int, on: Int, off: Int, wPx: Int, hPx: Int): Bitmap {
    val bmp = Bitmap.createBitmap(wPx, hPx, Bitmap.Config.ARGB_8888)
    val canvas = Canvas(bmp)
    val paint = Paint(Paint.ANTI_ALIAS_FLAG)
    val gap = hPx * 0.33f
    val segW = (wPx - gap * (total - 1)) / total
    val radius = hPx * 0.12f
    for (i in 0 until total) {
      paint.color = if (i < lit) on else off
      val x = i * (segW + gap)
      canvas.drawRoundRect(RectF(x, 0f, x + segW, hPx.toFloat()), radius, radius, paint)
    }
    return bmp
  }

  private fun buildScheduleNotification(): Notification {
    val manager = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && manager.getNotificationChannel(CHANNEL_ID) == null) {
      val channel = NotificationChannel(CHANNEL_ID, "App blocking", NotificationManager.IMPORTANCE_LOW)
      channel.description = "Shows whether you are in a Work block or a Break, and how long is left."
      channel.setShowBadge(false)
      manager.createNotificationChannel(channel)
    }
    val launchIntent = packageManager.getLaunchIntentForPackage(ownPackageName)
    val contentIntent = launchIntent?.let {
      PendingIntent.getActivity(this, 0, it, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
    }
    val now = System.currentTimeMillis()
    val card = scheduleCard(now)
    lastScheduleNotificationKey = cardKey(card)
    val off = (card.look.fg and 0x00FFFFFF) or 0x4D000000

    fun buildViews(layoutRes: Int, segments: Int, wPx: Int, hPx: Int): RemoteViews {
      val views = RemoteViews(packageName, layoutRes)
      views.setInt(R.id.sched_root, "setBackgroundColor", card.look.bg)
      views.setTextViewText(R.id.sched_title, card.title)
      views.setTextColor(R.id.sched_title, card.look.fg)
      views.setTextColor(R.id.sched_time, card.look.fg)
      if (card.countdownToMs > 0L) {
        // The chronometer ticks on its own (it is drawn by the system), so no re-post every second.
        val base = SystemClock.elapsedRealtime() + (card.countdownToMs - now)
        views.setChronometer(R.id.sched_time, base, null, true)
        views.setChronometerCountDown(R.id.sched_time, true)
      } else {
        views.setChronometer(R.id.sched_time, SystemClock.elapsedRealtime(), null, false)
        views.setTextViewText(R.id.sched_time, card.staticTime)
      }
      if (card.fraction >= 0f) {
        views.setViewVisibility(R.id.sched_bar, View.VISIBLE)
        views.setImageViewBitmap(R.id.sched_bar, segmentBar(litSegments(card.fraction, segments), segments, card.look.fg, off, wPx, hPx))
      } else {
        views.setViewVisibility(R.id.sched_bar, View.GONE)
      }
      return views
    }
    val dismissedIntent = Intent(this, BlockingForegroundService::class.java).apply { action = ACTION_NOTIF_DISMISSED }
    val dismissedPendingIntent = PendingIntent.getService(
      this, 2, dismissedIntent, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
    )
    return NotificationCompat.Builder(this, CHANNEL_ID)
      .setContentTitle(card.title)
      .setContentText(if (card.countdownToMs > 0L) ScheduleMode.leftText(card.countdownToMs - now) else card.staticTime)
      .setSmallIcon(R.drawable.ic_stat_tint)
      // Colours the whole notification, Android's own strip with the flame and "TINT" included.
      .setColor(card.look.bg)
      .setColorized(true)
      .setOngoing(true)
      .setOnlyAlertOnce(true)
      .setContentIntent(contentIntent)
      .setDeleteIntent(dismissedPendingIntent)
      .setPriority(NotificationCompat.PRIORITY_LOW)
      .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
      .setCustomContentView(buildViews(R.layout.notification_schedule, COMPACT_SEGMENTS, 360, 24))
      .setCustomBigContentView(buildViews(R.layout.notification_schedule_big, BIG_SEGMENTS, 960, 42))
      .setStyle(NotificationCompat.DecoratedCustomViewStyle())
      .build()
  }

  // What the notification says is running. Plain words on purpose: this is the
  // text Google's reviewers and the user see in the tray.
  private fun notificationHeadline(): String = when {
    challengeMode && System.currentTimeMillis() < startAtMs -> "7 Day Lock In"
    challengeMode -> "7 Day Lock In Active"
    else -> "Focus session active"
  }

  private fun notificationDetail(): String = when {
    challengeMode && System.currentTimeMillis() < startAtMs -> "Your selected apps will be blocked once it starts."
    challengeMode -> "Monitoring your selected apps to protect your focus streak."
    isPaused -> "Paused. Tap play to resume."
    else -> "Blocking your selected apps until the timer ends."
  }

  // "6d 23h 59m" while there are days left, "5h 12m" on the last day.
  private fun formatChallengeTimeLeft(): String {
    val now = System.currentTimeMillis()
    if (now < startAtMs) {
      val wait = startAtMs - now
      val h = wait / 3_600_000L
      val m = (wait % 3_600_000L) / 60_000L
      return if (h > 0) "Starts in ${h}h ${m}m" else "Starts in ${m}m"
    }
    val remaining = (endAtMs - System.currentTimeMillis()).coerceAtLeast(0L)
    val days = remaining / 86_400_000L
    val hours = (remaining % 86_400_000L) / 3_600_000L
    val mins = (remaining % 3_600_000L) / 60_000L
    return if (days > 0) "${days}d ${hours}h ${mins}m" else "${hours}h ${mins}m"
  }

  // The app's own launcher icon (the TINT logo) as a bitmap for the
  // notification's left image, with rounded corners like the icon on the home
  // screen (a plain square looked harsh next to the card's rounded edge). The
  // corners are cut with an anti-aliased shader so they are smooth, and are
  // transparent so the card colour shows through. Null if it can't be read --
  // caller falls back to the pixel flame.
  private fun buildLogoBitmap(): Bitmap? {
    return try {
      val drawable = packageManager.getApplicationIcon(ownPackageName)
      val size = 144
      val raw = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888)
      drawable.setBounds(0, 0, size, size)
      drawable.draw(Canvas(raw))

      val rounded = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888)
      val paint = Paint(Paint.ANTI_ALIAS_FLAG)
      paint.shader = BitmapShader(raw, Shader.TileMode.CLAMP, Shader.TileMode.CLAMP)
      val radius = size * 0.225f
      Canvas(rounded).drawRoundRect(RectF(0f, 0f, size.toFloat(), size.toFloat()), radius, radius, paint)
      rounded
    } catch (e: Exception) {
      null
    }
  }

  private fun updateNotification() {
    val manager = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
    manager.notify(NOTIFICATION_ID, buildNotification())
  }

  // Draws FLAME_CELLS (the real bonfire's stage-3 pixel data) into a small
  // bitmap once per service instance, for use as the notification's large
  // icon — a real, full-color rendering of the app's own pixel-art flame
  // rather than a generic icon.
  private fun buildFlameBitmap(): Bitmap {
    val cellSize = 8
    val bitmap = Bitmap.createBitmap(
      FLAME_GRID_W * cellSize, FLAME_GRID_H * cellSize, Bitmap.Config.ARGB_8888
    )
    val canvas = Canvas(bitmap)
    val paint = Paint().apply { isAntiAlias = false }
    for (cell in FLAME_CELLS) {
      paint.color = cell.color
      val left = (cell.x * cellSize).toFloat()
      val top = (cell.y * cellSize).toFloat()
      canvas.drawRect(left, top, left + cellSize, top + cellSize, paint)
    }
    return bitmap
  }

  private fun startPolling() {
    stopPolling()
    val runnable = object : Runnable {
      override fun run() {
        // Belt-and-braces: this service only ever hears about a session
        // ending via an explicit ACTION_STOP from the JS side (finishSession/
        // exitSession). If the app gets killed, crashes, or its timer just
        // doesn't fire exactly when expected, nothing was ever telling this
        // service to stop — it would keep blocking apps indefinitely past
        // the session's actual end time, with no way to notice short of
        // force-clearing the app. Checked here (not inside
        // checkForegroundApp(), which skips its own work while the screen
        // is off) so it still fires on schedule even with the screen off.
        if (endAtMs > 0L && System.currentTimeMillis() >= endAtMs) {
          // Done, unless a schedule is saved: then it carries on with just the schedule.
          if (stopBlockingAndSelf()) return
        }
        // A focus session's extra apps lapse at the session's end. The
        // challenge itself keeps running.
        if (sessionEndAtMs > 0L && System.currentTimeMillis() >= sessionEndAtMs) {
          sessionExtraPackages = emptySet()
          sessionEndAtMs = 0L
        }
        // Challenge countdown is plain text ("6d 23h"), not a ticking
        // chronometer, so it needs an occasional refresh.
        if (challengeMode &&
          System.currentTimeMillis() - lastNotificationRefreshMs >= NOTIFICATION_REFRESH_MS
        ) {
          lastNotificationRefreshMs = System.currentTimeMillis()
          try { updateNotification() } catch (e: Exception) { }
        }
        // Once a second with a schedule saved: bookkeeping (see scheduleTick) and the schedule's
        // notification ("Work · 42 min left"), redrawn only when its words change.
        if (scheduleOn && System.currentTimeMillis() - lastScheduleTickMs >= SCHEDULE_NOTIFICATION_TICK_MS) {
          lastScheduleTickMs = System.currentTimeMillis()
          try { scheduleTick(lastScheduleTickMs) } catch (e: Exception) { }
          if (!challengeMode && !sessionRunning) {
            try { refreshScheduleNotification() } catch (e: Exception) { }
          }
        }
        // A single bad poll must never kill the whole loop. checkForegroundApp()
        // reads a live UsageEvents cursor, and a burst of foreground-transition
        // events in quick succession (e.g. home -> recents -> straight back
        // into a blocked app, all within about a second) is exactly the kind
        // of rapid churn that can make that read throw mid-iteration. Before
        // this try/catch, an uncaught exception here aborted this Runnable
        // before it reached the postDelayed call below -- permanently
        // stopping polling for the rest of the session, silently, with no
        // crash and no way to notice short of ending and restarting the
        // session. This was the real cause behind "block the app once, then
        // it never blocks again this session" reports.
        try {
          checkForegroundApp()
        } catch (e: Exception) {
        }
        handler.postDelayed(this, POLL_INTERVAL_MS)
      }
    }
    pollRunnable = runnable
    handler.post(runnable)
  }

  private fun stopPolling() {
    pollRunnable?.let { handler.removeCallbacks(it) }
    pollRunnable = null
  }

  // One tap on a blocked app = one more "urge" for that day, counted only
  // when a fresh block screen actually goes up (not on every poll).
  private fun recordBlockedOpen(pkg: String?) {
    if (pkg == null) return
    try {
      val day = java.text.SimpleDateFormat("yyyyMMdd", java.util.Locale.US).format(java.util.Date())
      val prefs = getSharedPreferences(STATS_PREFS_NAME, Context.MODE_PRIVATE)
      val key = STATS_KEY_PREFIX + day + "_" + pkg
      prefs.edit().putInt(key, prefs.getInt(key, 0) + 1).apply()
    } catch (e: Exception) {
      // Stats are best-effort; never let them affect blocking.
    }
  }

  private fun persistChallenge() {
    getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE).edit()
      .putBoolean(KEY_ACTIVE, true)
      .putStringSet(KEY_PACKAGES, blockedPackages)
      .putLong(KEY_END_AT, endAtMs)
      .putString(KEY_TITLE, title)
      .putLong(KEY_START_AT, startAtMs)
      .putLong(KEY_EMERGENCY_UNTIL, emergencyUntilMs)
      .apply()
  }

  private fun clearPersistedChallenge() {
    getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE).edit().clear().apply()
  }

  // Returns false (and clears) when nothing valid is saved.
  private fun loadPersistedChallenge(): Boolean {
    val prefs = getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
    if (!prefs.getBoolean(KEY_ACTIVE, false)) return false
    val end = prefs.getLong(KEY_END_AT, 0L)
    if (end <= System.currentTimeMillis()) {
      clearPersistedChallenge()
      return false
    }
    blockedPackages = prefs.getStringSet(KEY_PACKAGES, emptySet())?.toSet() ?: emptySet()
    endAtMs = end
    title = prefs.getString(KEY_TITLE, null)?.takeIf { it.isNotBlank() } ?: "7 Day Lock In"
    durationMins = 0
    isPaused = false
    challengeMode = true
    emergencyUntilMs = prefs.getLong(KEY_EMERGENCY_UNTIL, 0L)
    startAtMs = prefs.getLong(KEY_START_AT, 0L)
    return true
  }

  // Ends the focus session / challenge. With a schedule saved the service does NOT stop: it
  // carries on with just the schedule (returns false). Otherwise it stops (returns true).
  private fun stopBlockingAndSelf(): Boolean {
    clearPersistedChallenge()
    sessionExtraPackages = emptySet()
    sessionEndAtMs = 0L
    lastBlockedSeenAtMs = 0L
    if (scheduleOn) {
      // A fresh instance (the phone restarted the service) has nothing running yet: start it properly.
      if (pollRunnable == null) { startScheduleOnly(); return false }
      blockedPackages = emptySet()
      endAtMs = 0L
      isPaused = false
      challengeMode = false
      sessionRunning = false
      startAtMs = 0L
      emergencyUntilMs = 0L
      lastScheduleNotificationKey = ""
      try { updateNotification() } catch (e: Exception) { }
      return false
    }
    Watchdog.cancel(this)
    stopPolling()
    removeOverlay()
    @Suppress("DEPRECATION")
    stopForeground(true)
    stopSelf()
    return true
  }

  private fun checkForegroundApp() {
    // Screen off (or between checks) — nothing is actually visible to the
    // user right now, so skip the query and any overlay churn to save battery.
    val powerManager = getSystemService(Context.POWER_SERVICE) as? PowerManager
    if (powerManager != null && !powerManager.isInteractive) {
      if (!screenWasOff) {
        // Every open app pauses when the screen turns off and the visible ones
        // log a fresh "resumed" when it comes back, so start clean: this clears
        // any app whose pause Android never logged (see ForegroundTracker).
        screenWasOff = true
        tracker.clear()
        lastQueryEndMs = System.currentTimeMillis()
      }
      return
    }
    screenWasOff = false

    val scheduleNow = scheduleBlockedNow(System.currentTimeMillis())
    if (blockedPackages.isEmpty() && sessionExtraPackages.isEmpty() && scheduleNow.isEmpty()) {
      removeOverlay()
      // Nothing to cover (a Break, free time): stop reading the usage log. When a Work block
      // starts, the first read looks back far enough to see an app that is already open.
      if (scheduleOn) {
        tracker.clear()
        lastQueryEndMs = 0L
      }
      return
    }

    // Query failed -- an inconclusive reading. Do nothing rather than
    // guess; the next poll gets a real one.
    if (!updateForegroundState()) return
    val now = System.currentTimeMillis()

    // What to cover right now. A challenge that has not started yet, or an
    // emergency window, lifts the challenge's own apps (state above keeps
    // tracking); apps added by a focus session stay covered.
    val blocked = ChallengeGuard.effectiveBlocked(
      blockedPackages, challengeMode, startAtMs, emergencyUntilMs,
      sessionExtraPackages, sessionEndAtMs, now
    ) + scheduleNow
    if (blocked.isEmpty()) {
      removeOverlay()
      return
    }

    if (tracker.lastResumedPackage == ownPackageName) returningToTintUntilMs = 0L
    val openBlockedPackage = tracker.firstOpenIn(blocked)
    val blockedAppOpen = openBlockedPackage != null

    when {
      // Just tapped "Return to TINT" and TINT hasn't come up yet — don't
      // re-cover the blocked app in the meantime.
      blockedAppOpen && now < returningToTintUntilMs -> {
      }
      blockedAppOpen -> {
        lastBlockedSeenAtMs = now
        overlayForPackage = openBlockedPackage
        showOverlay()
      }
      // The blocked app really went away (home screen, another app):
      // drop the overlay right away, no lingering.
      else -> removeOverlay()
    }
  }

  // UsageStatsManager has no "what's in front right now" call, only a log of
  // activities coming to the front (resumed) and going away (paused /
  // stopped). An activity counts as open from its resume until its pause.
  //
  // Only looking at "which app resumed last" was the bypass: a quick flick
  // toward recents and back logs the launcher/recents resuming, but the
  // blocked app never actually paused, so it never logs a fresh resume
  // either -- the newest entry said "recents" while the blocked app was on
  // screen. Tracking pauses too means the blocked app stays "open" through
  // that flick and stays covered; actually leaving it logs a pause, which
  // drops the block immediately.
  //
  // Keyed by package/activity, valued by package.
  private val tracker = ForegroundTracker()
  private var lastQueryEndMs = 0L
  // True once a poll has seen the screen off, so the open-app list is cleared
  // once per screen-off (see ForegroundTracker).
  private var screenWasOff = false

  // Reads new events since the last read and updates the tracker.
  // Returns false only if the query itself failed.
  private fun updateForegroundState(): Boolean {
    val usm = getSystemService(Context.USAGE_STATS_SERVICE) as? UsageStatsManager ?: return false
    val end = System.currentTimeMillis()
    // Read from just before the last read (overlap catches events Android
    // logs late) rather than a fixed window, so state never ages out just
    // because nothing new happened for a while. Re-reading the overlap is
    // harmless: replaying the same events in order lands on the same state.
    // First read after (re)start: a challenge replays further back, so after
    // the phone kills and restarts the service it can rebuild which app is
    // open instead of waiting for that app's next event.
    val firstLookback = if (challengeMode || scheduleOn) CHALLENGE_REPLAY_MS else LOOKBACK_MS
    val begin = if (lastQueryEndMs > 0L) lastQueryEndMs - QUERY_OVERLAP_MS else end - firstLookback
    val events = try {
      usm.queryEvents(begin, end)
    } catch (e: Exception) {
      return false
    }
    val event = UsageEvents.Event()
    while (events.hasNextEvent()) {
      events.getNextEvent(event)
      val pkg = event.packageName ?: continue
      val isQ = Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q
      val resumed = if (isQ) {
        event.eventType == UsageEvents.Event.ACTIVITY_RESUMED
      } else {
        @Suppress("DEPRECATION")
        event.eventType == UsageEvents.Event.MOVE_TO_FOREGROUND
      }
      val gone = if (isQ) {
        event.eventType == UsageEvents.Event.ACTIVITY_PAUSED ||
          event.eventType == UsageEvents.Event.ACTIVITY_STOPPED
      } else {
        @Suppress("DEPRECATION")
        event.eventType == UsageEvents.Event.MOVE_TO_BACKGROUND
      }
      // No "another app resumed, so forget the rest" rule: in split screen
      // several apps are open at once (see ForegroundTracker).
      if (resumed) {
        tracker.onResumed(pkg, event.className ?: "")
      } else if (gone) {
        tracker.onGone(pkg, event.className ?: "")
      }
    }
    lastQueryEndMs = end
    return true
  }

  // Plain LinearLayout doesn't consume the back button — unhandled, it falls
  // through to whatever's behind our window (the blocked app), letting the
  // user navigate it despite the overlay visually covering the screen. This
  // swallows BACK so the overlay is actually modal, not just a picture on top.
  private inner class BlockOverlayLayout(context: Context) : LinearLayout(context) {
    init {
      isFocusable = true
      isFocusableInTouchMode = true
    }
    override fun dispatchKeyEvent(event: KeyEvent): Boolean {
      if (event.keyCode == KeyEvent.KEYCODE_BACK) return true
      return super.dispatchKeyEvent(event)
    }
  }

  private fun requestAudioFocus() {
    val am = audioManager ?: return
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      val attrs = AudioAttributes.Builder()
        .setUsage(AudioAttributes.USAGE_ASSISTANCE_ACCESSIBILITY)
        .setContentType(AudioAttributes.CONTENT_TYPE_UNKNOWN)
        .build()
      val request = AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN)
        .setAudioAttributes(attrs)
        .setOnAudioFocusChangeListener(audioFocusChangeListener)
        .build()
      audioFocusRequest = request
      am.requestAudioFocus(request)
    } else {
      @Suppress("DEPRECATION")
      am.requestAudioFocus(audioFocusChangeListener, AudioManager.STREAM_MUSIC, AudioManager.AUDIOFOCUS_GAIN)
    }
  }

  private fun abandonAudioFocus() {
    val am = audioManager ?: return
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      audioFocusRequest?.let { am.abandonAudioFocusRequest(it) }
      audioFocusRequest = null
    } else {
      @Suppress("DEPRECATION")
      am.abandonAudioFocus(audioFocusChangeListener)
    }
  }

  // One card per exam the person picked, nearest first, then the ones with no
  // date yet, at most four. Each is (EXAM NAME, "84 days" or a note such as
  // "Not announced"), and whether the value is a countdown. Counted now, when
  // the block screen appears, from the dates the app saved on the phone, so it
  // stays right through a 7 Day Lock In even if TINT itself is closed. Days
  // only, no hours or seconds, so nothing here has to keep ticking. Empty when
  // there is nothing to show.
  private data class ExamCard(val label: String, val value: String, val countdown: Boolean)

  private fun examCards(): List<ExamCard> {
    return try {
      val raw = getSharedPreferences(EXAM_PREFS_NAME, Context.MODE_PRIVATE).getString("items", null) ?: return emptyList()
      val arr = org.json.JSONArray(raw)
      val now = System.currentTimeMillis()
      val cards = ArrayList<ExamCard>()
      for (i in 0 until arr.length()) {
        val o = arr.getJSONObject(i)
        val name = o.optString("name", "")
        val at = o.optLong("atMs", 0L)
        val note = o.optString("note", "")
        if (name.isEmpty()) continue
        if (at > now) {
          val days = ((at - now + 86_399_999L) / 86_400_000L).toInt()
          cards.add(ExamCard(name.uppercase(), if (days == 1) "1 day" else "$days days", true))
        } else if (at == 0L && note.isNotEmpty()) {
          cards.add(ExamCard(name.uppercase(), note, false))
        }
        if (cards.size == 4) break
      }
      cards
    } catch (e: Exception) {
      emptyList()
    }
  }

  // The same pixel font the app uses for its timers and countdowns, shipped
  // with this module (assets/fonts). Falls back to a plain monospace face.
  private fun pixelTypeface(): android.graphics.Typeface {
    return try {
      android.graphics.Typeface.createFromAsset(assets, "fonts/VT323-Regular.ttf")
    } catch (e: Exception) {
      android.graphics.Typeface.MONOSPACE
    }
  }

  // The countdown cards, built the way the Today screen's are: a dark rounded
  // card with a small bold label above a big pixel-font number.
  private fun buildExamCards(): LinearLayout? {
    val cards = examCards()
    if (cards.isEmpty()) return null
    val d = resources.displayMetrics.density
    val pixel = pixelTypeface()
    val column = LinearLayout(this).apply {
      orientation = LinearLayout.VERTICAL
      gravity = Gravity.CENTER_HORIZONTAL
    }
    for ((index, c) in cards.withIndex()) {
      val card = LinearLayout(this).apply {
        orientation = LinearLayout.VERTICAL
        gravity = Gravity.CENTER_HORIZONTAL
        background = android.graphics.drawable.GradientDrawable().apply {
          setColor(0xFF1A1A1A.toInt())
          cornerRadius = 14f * d
          setStroke((1f * d).toInt().coerceAtLeast(1), 0xFF292929.toInt())
        }
        setPadding((16 * d).toInt(), (12 * d).toInt(), (16 * d).toInt(), (12 * d).toInt())
      }
      card.addView(TextView(this).apply {
        text = c.label
        textSize = 12f
        typeface = android.graphics.Typeface.DEFAULT_BOLD
        letterSpacing = 0.08f
        setTextColor(0xFFD6D6D6.toInt())
        gravity = Gravity.CENTER
      })
      card.addView(TextView(this).apply {
        text = c.value
        if (c.countdown) {
          typeface = pixel
          textSize = 36f
          setTextColor(0xFFFFFFFF.toInt())
        } else {
          typeface = android.graphics.Typeface.DEFAULT_BOLD
          textSize = 15f
          setTextColor(0xFFA5A5A5.toInt())
        }
        gravity = Gravity.CENTER
        includeFontPadding = false
        setPadding(0, (4 * d).toInt(), 0, 0)
      })
      val lp = LinearLayout.LayoutParams((300 * d).toInt(), LinearLayout.LayoutParams.WRAP_CONTENT)
      if (index > 0) lp.topMargin = (10 * d).toInt()
      column.addView(card, lp)
    }
    return column
  }

  private fun showOverlay() {
    overlayView?.let { existing ->
      if (existing.isAttachedToWindow) return
      // The OS can silently detach this overlay window on its own (seen
      // around recents/gesture-navigation transitions) without ever going
      // through our own removeOverlay() -- our bookkeeping never learns
      // about it, so overlayView keeps pointing at a view that isn't really
      // on screen anymore. Every subsequent poll's showOverlay() call was
      // hitting the early-return above and silently doing nothing, forever,
      // because it trusted a stale reference instead of checking reality.
      // That's the exact "block it once, then it never blocks again" bug:
      // no crash, no error, just a permanently-stuck belief that the block
      // screen is already showing when it isn't. Clear the stale reference
      // so a real, freshly-attached view gets added below instead.
      overlayView = null
    }
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M && !android.provider.Settings.canDrawOverlays(this)) {
      // No overlay permission — nothing we can draw. The foreground-app
      // detection still ran (harmless), we just can't show the block screen.
      return
    }
    val wm = windowManager ?: return

    val layout = BlockOverlayLayout(this).apply {
      orientation = LinearLayout.VERTICAL
      gravity = Gravity.CENTER
      setBackgroundColor(0xFF080810.toInt())
      setPadding(64, 64, 64, 64)
    }
    layout.addView(TextView(this).apply {
      text = BLOCK_SCREEN_LINES.random()
      textSize = 20f
      setTextColor(0xFFF5F5F5.toInt())
      gravity = Gravity.CENTER
    })
    layout.addView(TextView(this).apply {
      text = if (challengeMode) {
        "Blocked for your 7 Day Lock In. You've got this."
      } else if (!sessionRunning && scheduleOn) {
        val until = scheduleState(System.currentTimeMillis())?.untilMs ?: 0L
        if (until > 0L) "This app is paused during your Work block, until ${clockText(until)}." else "This app is paused during your Work block."
      } else {
        "This app is paused until your session ends."
      }
      textSize = 14f
      setTextColor(0xFFAAAAAA.toInt())
      gravity = Gravity.CENTER
      setPadding(0, 24, 0, 40)
    })
    buildExamCards()?.let { cards ->
      layout.addView(cards)
      // Space between the cards and the button.
      layout.addView(View(this), LinearLayout.LayoutParams(1, (28 * resources.displayMetrics.density).toInt()))
    }
    layout.addView(Button(this).apply {
      text = "Return to TINT"
      isAllCaps = false
      setTextColor(0xFF080810.toInt())
      background = GradientDrawable().apply {
        cornerRadius = 999f
        setColor(0xFFFF6A00.toInt())
      }
      stateListAnimator = null
      elevation = 0f
      setPadding(72, 32, 72, 32)
      // MATCH_PARENT so the button spans the same width as the content
      // column above it (what "Stay locked in..." wraps to), instead of
      // just hugging its own text.
      layoutParams = LinearLayout.LayoutParams(
        LinearLayout.LayoutParams.MATCH_PARENT,
        LinearLayout.LayoutParams.WRAP_CONTENT
      ).apply { topMargin = 56 }
      setOnClickListener {
        returningToTintUntilMs = System.currentTimeMillis() + RETURN_TO_TINT_GRACE_MS
        removeOverlay()
        val launchIntent = packageManager.getLaunchIntentForPackage(ownPackageName)
        launchIntent?.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_REORDER_TO_FRONT)
        launchIntent?.let { startActivity(it) }
      }
    })

    val overlayType = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
    } else {
      @Suppress("DEPRECATION")
      WindowManager.LayoutParams.TYPE_SYSTEM_ALERT
    }
    val params = WindowManager.LayoutParams(
      WindowManager.LayoutParams.MATCH_PARENT,
      WindowManager.LayoutParams.MATCH_PARENT,
      overlayType,
      WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN,
      PixelFormat.OPAQUE
    )
    try {
      wm.addView(layout, params)
      overlayView = layout
      if (challengeMode) recordBlockedOpen(overlayForPackage)
      layout.requestFocus()
      requestAudioFocus()
    } catch (e: Exception) {
      // Some OEMs revoke the overlay permission silently or restrict this
      // window type — fail safe, skip this cycle rather than crash.
    }
  }

  private fun removeOverlay() {
    val view = overlayView ?: return
    try {
      windowManager?.removeView(view)
    } catch (e: Exception) {
      // Already removed / window gone — nothing to do.
    }
    overlayView = null
    abandonAudioFocus()
  }
}
