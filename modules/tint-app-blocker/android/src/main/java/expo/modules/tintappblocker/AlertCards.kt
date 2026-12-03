package expo.modules.tintappblocker

import android.app.AlarmManager
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.os.Build
import android.widget.RemoteViews
import androidx.core.app.NotificationCompat
import org.json.JSONObject

// Every pop-up alert TINT shows (heads-ups before a block, good morning, daily progress, session over, ...) as a card in
// the same style as the always-on schedule card: a flat coloured card with the TINT header, a bold heading and a line under it.
// Android's own notification scheduling cannot do custom looks, so TINT schedules them itself:
//   - the app sends each alert (id, time, words, colour) and it is saved on the phone;
//   - an alarm (the phone's alarm clock service) wakes TINT at that time and the card is posted;
//   - after a phone restart the saved alerts are armed again (BootReceiver).
internal object AlertCards {
  private const val PREFS = "tint_alert_cards"
  private const val PREFIX = "a_"
  /** An alert that was due while the phone was off is still shown after a restart if it is no older than this. */
  private const val LATE_OK_MS = 15 * 60_000L

  private fun prefs(ctx: Context) = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

  private fun pending(ctx: Context, id: String): PendingIntent =
    PendingIntent.getBroadcast(
      ctx, id.hashCode(),
      Intent(ctx, AlertCardReceiver::class.java).setAction("tint.alert.$id").putExtra("id", id),
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
    )

  private fun arm(ctx: Context, id: String, atMs: Long) {
    val alarms = ctx.getSystemService(Context.ALARM_SERVICE) as? AlarmManager ?: return
    val pi = pending(ctx, id)
    try {
      // To the minute when the phone allows exact alarms (always before Android 12); otherwise as close as the phone lets it.
      if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S || alarms.canScheduleExactAlarms()) {
        alarms.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, atMs, pi)
      } else {
        alarms.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, atMs, pi)
      }
    } catch (e: Exception) {
      try { alarms.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, atMs, pi) } catch (e2: Exception) { }
    }
  }

  /** Saves the alert and sets its alarm. The same id replaces the earlier one. False if the time has passed. */
  fun schedule(ctx: Context, id: String, atMs: Long, title: String, body: String, look: String, channelId: String): Boolean {
    if (atMs <= System.currentTimeMillis() + 1_000L) return false
    val o = JSONObject().put("at", atMs).put("t", title).put("b", body).put("l", look).put("c", channelId)
    prefs(ctx).edit().putString(PREFIX + id, o.toString()).apply()
    arm(ctx, id, atMs)
    return true
  }

  /** True if this alert is saved and waiting for its time. */
  fun isPending(ctx: Context, id: String): Boolean = prefs(ctx).contains(PREFIX + id)

  fun cancel(ctx: Context, id: String) {
    try { (ctx.getSystemService(Context.ALARM_SERVICE) as? AlarmManager)?.cancel(pending(ctx, id)) } catch (e: Exception) { }
    prefs(ctx).edit().remove(PREFIX + id).apply()
  }

  /** Cancels every saved alert whose id starts with [idPrefix] ("" = all of them). */
  fun cancelPrefix(ctx: Context, idPrefix: String) {
    for (key in prefs(ctx).all.keys.toList()) {
      if (key.startsWith(PREFIX + idPrefix)) cancel(ctx, key.substring(PREFIX.length))
    }
  }

  /** The alarm went off: show the saved alert. */
  fun fire(ctx: Context, id: String) {
    val raw = prefs(ctx).getString(PREFIX + id, null) ?: return
    prefs(ctx).edit().remove(PREFIX + id).apply()
    try {
      val o = JSONObject(raw)
      post(ctx, id, o.optString("t"), o.optString("b"), o.optString("l"), o.optString("c", "tint-alerts"))
    } catch (e: Exception) { }
  }

  /** After a restart (or an app update) the alarms are gone: set them again, and show ones that were just missed. */
  fun rescheduleAll(ctx: Context, now: Long) {
    for ((key, v) in prefs(ctx).all.entries.toList()) {
      if (!key.startsWith(PREFIX) || v !is String) continue
      val id = key.substring(PREFIX.length)
      try {
        val at = JSONObject(v).optLong("at", 0L)
        if (at > now + 1_000L) arm(ctx, id, at)
        else if (now - at <= LATE_OK_MS) fire(ctx, id)
        else prefs(ctx).edit().remove(key).apply()
      } catch (e: Exception) { prefs(ctx).edit().remove(key).apply() }
    }
  }

  private fun cardBackground(look: AlertLook): Int = when (look) {
    AlertLook.BLACK -> R.drawable.alert_card_black
    AlertLook.WHITE -> R.drawable.alert_card_white
    AlertLook.ORANGE -> R.drawable.alert_card_orange
    AlertLook.GREY -> R.drawable.alert_card_grey
    AlertLook.GRAPHITE -> R.drawable.alert_card_graphite
    AlertLook.STONE -> R.drawable.alert_card_stone
  }

  private fun channelOf(id: String): Pair<String, Int> = when (id) {
    "tint-alerts" -> "Study alerts" to NotificationManager.IMPORTANCE_HIGH
    "tint_schedule_leave_v2" -> "Session reminders" to NotificationManager.IMPORTANCE_HIGH
    "tint_lockin_alert" -> "Lock In alerts" to NotificationManager.IMPORTANCE_HIGH
    "tint-plan" -> "Daily plan" to NotificationManager.IMPORTANCE_DEFAULT
    "tint-progress" -> "Daily progress" to NotificationManager.IMPORTANCE_DEFAULT
    "tint-lockin" -> "7 Day Lock In" to NotificationManager.IMPORTANCE_DEFAULT
    else -> "TINT alerts" to NotificationManager.IMPORTANCE_DEFAULT
  }

  /** Shows the card now. [notificationId] defaults to one made from [id], so the same alert replaces itself. */
  fun post(ctx: Context, id: String, title: String, body: String, look: String, channelId: String, notificationId: Int = id.hashCode()) {
    try {
      val manager = ctx.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && manager.getNotificationChannel(channelId) == null) {
        val (name, importance) = channelOf(channelId)
        val channel = NotificationChannel(channelId, name, importance)
        channel.setShowBadge(false)
        manager.createNotificationChannel(channel)
      }
      val l = AlertLook.of(look)
      val timeText = android.text.format.DateFormat.getTimeFormat(ctx).format(java.util.Date())
      fun views(layout: Int): RemoteViews {
        val v = RemoteViews(ctx.packageName, layout)
        val soft = (l.fg and 0x00FFFFFF) or 0xBF000000.toInt()
        // a rounded rectangle in the card colour (not a flat colour), so it is rounded whatever the phone draws around it
        v.setInt(R.id.alert_root, "setBackgroundResource", cardBackground(l))
        // the small header the system draws for the timer and schedule cards: round badge with the flame, "TINT", the time
        v.setInt(R.id.alert_icon_bg, "setColorFilter", l.fg)
        v.setInt(R.id.alert_icon, "setColorFilter", l.bg)
        v.setTextColor(R.id.alert_app, soft)
        v.setTextViewText(R.id.alert_time, "· $timeText")
        v.setTextColor(R.id.alert_time, soft)
        v.setTextViewText(R.id.alert_title, title)
        v.setTextColor(R.id.alert_title, l.fg)
        v.setTextViewText(R.id.alert_body, body)
        v.setTextColor(R.id.alert_body, (l.fg and 0x00FFFFFF) or 0xD9000000.toInt())
        return v
      }
      val launch = ctx.packageManager.getLaunchIntentForPackage(ctx.packageName)
      val open = launch?.let { PendingIntent.getActivity(ctx, 3, it, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE) }
      manager.notify(
        notificationId,
        NotificationCompat.Builder(ctx, channelId)
          .setContentTitle(title)
          .setContentText(body)
          .setSmallIcon(R.drawable.ic_stat_tint)
          .setColor(0xFFF45F01.toInt())
          .setPriority(NotificationCompat.PRIORITY_HIGH)
          .setAutoCancel(true)
          .setContentIntent(open)
          .setCustomContentView(views(R.layout.notification_alert))
          .setCustomBigContentView(views(R.layout.notification_alert_big))
          // No DecoratedCustomViewStyle: the card draws its own header and fills the whole notification (see
          // notification_alert.xml), so it is rounded and coloured like the timer and schedule cards.
          // Each alert is its own group, so the phone does not fold several of them into one grey "TINT" bundle.
          .setGroup("tint_alert_$notificationId")
          .setGroupAlertBehavior(NotificationCompat.GROUP_ALERT_ALL)
          .build()
      )
    } catch (e: Exception) { }
  }
}

/** Wakes up for a saved alert (see AlertCards). Not exported: only TINT's own alarms reach it. */
class AlertCardReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    val id = intent.getStringExtra("id") ?: return
    AlertCards.fire(context, id)
  }
}
