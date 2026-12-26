package expo.modules.strictalarm

import android.app.AlarmManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import org.json.JSONArray
import org.json.JSONObject

/** One ring the phone should sound, even with the app closed. */
data class AlarmItem(val id: String, val at: Long, val title: String, val body: String, val tone: String) {
  fun toJson(): JSONObject = JSONObject()
    .put("id", id).put("at", at).put("title", title).put("body", body).put("tone", tone)

  companion object {
    fun fromJson(o: JSONObject) = AlarmItem(
      o.optString("id"), o.optLong("at"), o.optString("title"), o.optString("body"), o.optString("tone")
    )
  }
}

/** Saves the planned rings and books them with the system alarm clock. */
object AlarmStore {
  private const val PREFS = "familyhub_strict_alarm"
  private const val KEY_ITEMS = "items"
  private const val KEY_RINGING = "ringing"
  const val EXTRA_ITEM = "item"

  private fun prefs(c: Context) = c.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

  fun load(c: Context): List<AlarmItem> {
    val raw = prefs(c).getString(KEY_ITEMS, null) ?: return emptyList()
    return try {
      val arr = JSONArray(raw)
      (0 until arr.length()).map { AlarmItem.fromJson(arr.getJSONObject(it)) }
    } catch (e: Exception) {
      emptyList()
    }
  }

  private fun save(c: Context, items: List<AlarmItem>) {
    val arr = JSONArray()
    items.forEach { arr.put(it.toJson()) }
    prefs(c).edit().putString(KEY_ITEMS, arr.toString()).apply()
  }

  fun ringing(c: Context): AlarmItem? {
    val raw = prefs(c).getString(KEY_RINGING, null) ?: return null
    return try { AlarmItem.fromJson(JSONObject(raw)) } catch (e: Exception) { null }
  }

  fun setRinging(c: Context, item: AlarmItem?) {
    prefs(c).edit().apply {
      if (item == null) remove(KEY_RINGING) else putString(KEY_RINGING, item.toJson().toString())
    }.apply()
  }

  /** Replaces every booked ring with [items]. */
  fun replaceAll(c: Context, items: List<AlarmItem>) {
    load(c).forEach { cancel(c, it) }
    val now = System.currentTimeMillis()
    val future = items.filter { it.at > now }
    save(c, future)
    future.forEach { book(c, it) }
  }

  /** Books saved rings again (after a restart or an update). */
  fun rebookAll(c: Context) {
    val now = System.currentTimeMillis()
    val future = load(c).filter { it.at > now - 60_000 }
    save(c, future)
    future.forEach { book(c, it) }
  }

  fun forget(c: Context, id: String) {
    save(c, load(c).filter { it.id != id })
  }

  private fun alarmIntent(c: Context, item: AlarmItem?, id: String): PendingIntent {
    val i = Intent(c, AlarmReceiver::class.java)
      .setData(Uri.parse("familyhub-alarm://ring/" + Uri.encode(id)))
    if (item != null) i.putExtra(EXTRA_ITEM, item.toJson().toString())
    return PendingIntent.getBroadcast(
      c, 0, i, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
    )
  }

  fun openAppIntent(c: Context): PendingIntent? {
    val launch = c.packageManager.getLaunchIntentForPackage(c.packageName) ?: return null
    launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
    return PendingIntent.getActivity(
      c, 7301, launch, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
    )
  }

  private fun book(c: Context, item: AlarmItem) {
    val am = c.getSystemService(Context.ALARM_SERVICE) as AlarmManager
    val pi = alarmIntent(c, item, item.id)
    try {
      val canExact = Build.VERSION.SDK_INT < Build.VERSION_CODES.S || am.canScheduleExactAlarms()
      if (canExact) {
        // the system's own "alarm clock" slot: rings on time even in battery saving
        val show = openAppIntent(c) ?: pi
        am.setAlarmClock(AlarmManager.AlarmClockInfo(item.at, show), pi)
      } else {
        am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, item.at, pi)
      }
    } catch (e: SecurityException) {
      am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, item.at, pi)
    }
  }

  private fun cancel(c: Context, item: AlarmItem) {
    val am = c.getSystemService(Context.ALARM_SERVICE) as AlarmManager
    am.cancel(alarmIntent(c, null, item.id))
  }
}
