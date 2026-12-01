package expo.modules.tintappblocker

import android.app.ActivityManager
import android.app.AlarmManager
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.os.Build
import android.os.SystemClock

// (Also keeps the schedule's blocking running all day.)
// Keeps a running 7 Day Lock In blocking even when the phone ends the blocking
// service. Phones do that: Android's own limits, "battery optimisation" and some
// makers' task killers can stop a background service after hours or a day, and
// nothing then started it again until TINT was opened (reported as "after about
// a day Instagram just opens").
//
// While a Lock In is saved as running, a repeating alarm wakes this receiver
// every few minutes. If the service is no longer running it starts it again from
// the saved Lock In. If the phone refuses to start it from the background (newer
// Android versions can), the person gets a notification instead of silence:
// tapping it opens TINT, which turns blocking back on.
//
// Uses setAndAllowWhileIdle, an ordinary inexact alarm: no exact-alarm
// permission, nothing for Play Console to review.
internal object Watchdog {
  const val INTERVAL_MS = 5 * 60_000L
  private const val REQUEST_CODE = 8422
  private const val ALERT_CHANNEL_ID = "tint_lockin_alert"
  private const val ALERT_ID = 8423

  private fun alarmIntent(context: Context): PendingIntent =
    PendingIntent.getBroadcast(
      context, REQUEST_CODE, Intent(context, WatchdogReceiver::class.java),
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
    )

  /** (Re)arms the next check, replacing any earlier one. */
  fun schedule(context: Context, delayMs: Long = INTERVAL_MS) {
    try {
      val alarms = context.getSystemService(Context.ALARM_SERVICE) as? AlarmManager ?: return
      alarms.setAndAllowWhileIdle(
        AlarmManager.ELAPSED_REALTIME_WAKEUP, SystemClock.elapsedRealtime() + delayMs, alarmIntent(context)
      )
    } catch (e: Exception) {
      // Best-effort: an app open or a reboot still brings blocking back.
    }
  }

  fun cancel(context: Context) {
    try {
      (context.getSystemService(Context.ALARM_SERVICE) as? AlarmManager)?.cancel(alarmIntent(context))
    } catch (e: Exception) {
    }
    clearStoppedNotice(context)
  }

  /** True if the blocking service is running right now (this app's own services only). */
  @Suppress("DEPRECATION")
  fun isServiceRunning(context: Context): Boolean {
    return try {
      val manager = context.getSystemService(Context.ACTIVITY_SERVICE) as? ActivityManager ?: return false
      manager.getRunningServices(Int.MAX_VALUE).any {
        it.service.className == BlockingForegroundService::class.java.name
      }
    } catch (e: Exception) {
      false
    }
  }

  /** "Blocking is off" notice, shown only when the service could not be brought back. */
  fun showStoppedNotice(context: Context) {
    try {
      val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
        manager.createNotificationChannel(
          NotificationChannel(ALERT_CHANNEL_ID, "Lock In alerts", NotificationManager.IMPORTANCE_HIGH)
        )
      }
      val stopped = AlertLines.stopped(java.text.SimpleDateFormat("yyyyMMdd", java.util.Locale.US).format(java.util.Date()))
      val launch = context.packageManager.getLaunchIntentForPackage(context.packageName) ?: return
      launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_REORDER_TO_FRONT)
      val open = PendingIntent.getActivity(
        context, REQUEST_CODE, launch, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
      )
      val builder = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
        Notification.Builder(context, ALERT_CHANNEL_ID)
      } else {
        @Suppress("DEPRECATION")
        Notification.Builder(context)
      }
      builder
        .setSmallIcon(R.drawable.ic_stat_tint)
        .setContentTitle(stopped.first)
        .setContentText(stopped.second)
        .setContentIntent(open)
        .setAutoCancel(true)
      manager.notify(ALERT_ID, builder.build())
    } catch (e: Exception) {
    }
  }

  fun clearStoppedNotice(context: Context) {
    try {
      (context.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager)?.cancel(ALERT_ID)
    } catch (e: Exception) {
    }
  }
}

class WatchdogReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    // The Lock In ended or was left: nothing to watch, and the alarm chain stops.
    if (!BlockingForegroundService.hasActiveChallenge(context) && !BlockingForegroundService.hasSchedulePlan(context)) return
    // A phone put down and left asleep still gets its "you left your session" reminder: this alarm wakes every few minutes.
    LeaveReminders.check(context, System.currentTimeMillis())
    // Arm the next check first, so a failure below can never break the chain.
    Watchdog.schedule(context)
    if (Watchdog.isServiceRunning(context)) return
    val serviceIntent = Intent(context, BlockingForegroundService::class.java).apply {
      action = BlockingForegroundService.ACTION_WATCHDOG
    }
    try {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
        context.startForegroundService(serviceIntent)
      } else {
        context.startService(serviceIntent)
      }
    } catch (e: Exception) {
      // The phone refused to start it from the background: say so instead of
      // failing silently.
      Watchdog.showStoppedNotice(context)
    }
  }
}
