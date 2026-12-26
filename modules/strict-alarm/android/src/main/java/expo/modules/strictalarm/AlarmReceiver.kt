package expo.modules.strictalarm

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import androidx.core.content.ContextCompat
import org.json.JSONObject

/** Fired by the system alarm clock: starts the ringing service. */
class AlarmReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    val raw = intent.getStringExtra(AlarmStore.EXTRA_ITEM) ?: return
    val item = try { AlarmItem.fromJson(JSONObject(raw)) } catch (e: Exception) { return }
    AlarmStore.forget(context, item.id)
    val svc = Intent(context, AlarmService::class.java)
      .setAction(AlarmService.ACTION_RING)
      .putExtra(AlarmStore.EXTRA_ITEM, raw)
    try {
      ContextCompat.startForegroundService(context, svc)
    } catch (e: Exception) {
      // the app's own notifications still ring as a backup
    }
  }
}
