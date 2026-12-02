package androidx.core.app

import android.app.Notification
import android.app.PendingIntent
import android.content.Context
import android.graphics.Bitmap
import android.widget.RemoteViews

class NotificationCompat {
  companion object {
    const val PRIORITY_LOW = -1
    const val PRIORITY_HIGH = 1
    const val FOREGROUND_SERVICE_IMMEDIATE = 1
    const val CATEGORY_REMINDER = "reminder"
    const val GROUP_ALERT_ALL = 0
  }
  open class Style
  class DecoratedCustomViewStyle : Style()
  class Builder(ctx: Context, channelId: String) {
    fun setContentTitle(t: CharSequence?) = this
    fun setContentText(t: CharSequence?) = this
    fun setSmallIcon(i: Int) = this
    fun setColor(c: Int) = this
    fun setColorized(b: Boolean) = this
    fun setOngoing(b: Boolean) = this
    fun setOnlyAlertOnce(b: Boolean) = this
    fun setAutoCancel(b: Boolean) = this
    fun setCategory(c: String?) = this
    fun setContentIntent(p: PendingIntent?) = this
    fun setDeleteIntent(p: PendingIntent?) = this
    fun setPriority(p: Int) = this
    fun setForegroundServiceBehavior(b: Int) = this
    fun setCustomContentView(v: RemoteViews?) = this
    fun setCustomBigContentView(v: RemoteViews?) = this
    fun setStyle(s: Style?) = this
    fun setGroup(g: String?) = this
    fun setGroupAlertBehavior(b: Int) = this
    fun setLargeIcon(b: Bitmap?) = this
    fun addAction(i: Int, t: CharSequence?, p: PendingIntent?) = this
    fun build(): Notification = throw NotImplementedError()
  }
}
