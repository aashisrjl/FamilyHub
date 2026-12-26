package expo.modules.strictalarm

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

/** Alarms are forgotten by the system on restart: book them again. */
class BootReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    try {
      AlarmStore.rebookAll(context)
    } catch (e: Exception) {
      // nothing else to do
    }
  }
}
