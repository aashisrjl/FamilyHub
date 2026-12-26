package expo.modules.strictalarm

import android.app.NotificationManager
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.Settings
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.kotlin.records.Field
import expo.modules.kotlin.records.Record

class AlarmRecord : Record {
  @Field var id: String = ""
  @Field var at: Double = 0.0
  @Field var title: String = "Alarm"
  @Field var body: String = ""
  @Field var tone: String = ""
}

class StrictAlarmModule : Module() {
  private val context: Context
    get() = appContext.reactContext ?: throw Exceptions.ReactContextLost()

  override fun definition() = ModuleDefinition {
    Name("StrictAlarm")

    /** Replaces every booked ring. Each item: id, at (ms), title, body, tone. */
    Function("setAlarms") { items: List<AlarmRecord> ->
      val list = items.filter { it.id.isNotEmpty() }
        .map { AlarmItem(it.id, it.at.toLong(), it.title, it.body, it.tone) }
      AlarmStore.replaceAll(context, list)
    }

    /** Id of the ring that is sounding now, or null. */
    Function("ringingId") {
      AlarmStore.ringing(context)?.id
    }

    Function("stopRinging") {
      AlarmService.stop(context)
    }

    /** Lets the ring screen show on top of the lock screen. */
    Function("showOverLockScreen") { on: Boolean ->
      val activity = appContext.currentActivity
      if (activity != null) {
        activity.runOnUiThread {
          if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O_MR1) {
            activity.setShowWhenLocked(on)
            activity.setTurnScreenOn(on)
          } else {
            @Suppress("DEPRECATION")
            val f = android.view.WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED or
              android.view.WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON
            if (on) activity.window.addFlags(f) else activity.window.clearFlags(f)
          }
        }
      }
    }

    /** False when Android 14+ blocks the full-screen alarm for this app. */
    Function("canShowFullScreen") {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
        val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        nm.canUseFullScreenIntent()
      } else {
        true
      }
    }

    Function("openFullScreenSettings") {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
        val i = Intent(Settings.ACTION_MANAGE_APP_USE_FULL_SCREEN_INTENT)
          .setData(Uri.parse("package:" + context.packageName))
          .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        try { context.startActivity(i) } catch (e: Exception) {}
      }
    }
  }
}
