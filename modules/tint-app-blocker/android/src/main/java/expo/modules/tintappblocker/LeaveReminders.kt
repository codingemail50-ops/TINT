package expo.modules.tintappblocker

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.os.Build
import androidx.core.app.NotificationCompat

// "You left your session" reminders: one after 2 minutes, one more after 10, then quiet. They are a banner on the home
// screen (a high-importance channel; where the person has switched banners off Android shows a normal notification instead).
//
// Checked from two places, so a phone put down and left asleep still reminds: the blocking service's once-a-second timer
// (which sleeps with the phone) and the watchdog alarm (which wakes every few minutes and needs nothing new).
internal object LeaveReminders {
  // v2: a channel's importance cannot be changed after it is created, and the first one was only "default".
  private const val CHANNEL_ID = "tint_schedule_leave_v2"
  private const val NOTIFICATION_ID = 8425

  /** Posts the reminder that is due, if any. Safe to call as often as you like. */
  fun check(ctx: Context, now: Long) {
    try {
      val leftKey = ScheduleSessionStore.leftKey(ctx)
      if (leftKey.isEmpty()) return
      val plan = SchedulePlanPrefs.load(ctx) ?: return
      val st = ScheduleMode.evaluate(plan.blocks, now, java.util.TimeZone.getDefault(), plan.holidays, ScheduleSessionStore.skippedBreakKey(ctx))
      if (st.phase != SchedulePhase.WORK || st.key != leftKey) return
      val due = ScheduleMode.dueLeaveReminder(now - ScheduleSessionStore.leftAt(ctx), ScheduleSessionStore.leftStage(ctx))
      if (due == 0) return
      ScheduleSessionStore.setLeftStage(ctx, due)
      val (title, body) = AlertLines.leftSession(st.key + "|" + due, due, ScheduleMode.leftText(st.untilMs - now))
      post(ctx, title, body)
    } catch (e: Exception) { }
  }

  private fun post(ctx: Context, title: String, text: String) {
    val manager = ctx.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && manager.getNotificationChannel(CHANNEL_ID) == null) {
      val channel = NotificationChannel(CHANNEL_ID, "Session reminders", NotificationManager.IMPORTANCE_HIGH)
      channel.description = "A reminder when you leave a Work block in the middle."
      channel.setShowBadge(false)
      manager.createNotificationChannel(channel)
    }
    val launchIntent = ctx.packageManager.getLaunchIntentForPackage(ctx.packageName)
    val contentIntent = launchIntent?.let {
      PendingIntent.getActivity(ctx, 3, it, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
    }
    manager.notify(
      NOTIFICATION_ID,
      NotificationCompat.Builder(ctx, CHANNEL_ID)
        .setContentTitle(title)
        .setContentText(text)
        .setSmallIcon(R.drawable.ic_stat_tint)
        .setColor(0xFFF45F01.toInt())
        .setPriority(NotificationCompat.PRIORITY_HIGH)
        .setCategory(NotificationCompat.CATEGORY_REMINDER)
        .setAutoCancel(true)
        .setOnlyAlertOnce(true)
        .setContentIntent(contentIntent)
        .build()
    )
  }

  fun cancel(ctx: Context) {
    try { (ctx.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager)?.cancel(NOTIFICATION_ID) } catch (e: Exception) { }
  }
}
