package expo.modules.strictalarm

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.media.AudioAttributes
import android.media.MediaPlayer
import android.media.RingtoneManager
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import androidx.core.app.NotificationCompat
import org.json.JSONObject

/**
 * Plays the alarm tone on a loop (on the alarm volume) and shows a
 * full-screen alarm until the app says it was stopped with the keyword or
 * photo. Keeps going when the app is swiped away or the notification is
 * cleared.
 */
class AlarmService : Service() {
  companion object {
    const val ACTION_RING = "expo.modules.strictalarm.RING"
    const val ACTION_STOP = "expo.modules.strictalarm.STOP"
    private const val CHANNEL = "familyhub-strict-alarm-ringing"
    private const val NOTIFICATION_ID = 73011
    private const val MAX_RING_MS = 60L * 60 * 1000 // give up after an hour

    fun stop(c: Context) {
      AlarmStore.setRinging(c, null)
      c.stopService(Intent(c, AlarmService::class.java))
    }
  }

  private var player: MediaPlayer? = null
  private var wakeLock: PowerManager.WakeLock? = null
  private val handler = Handler(Looper.getMainLooper())
  private val giveUp = Runnable { stop(this) }

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    if (intent?.action == ACTION_STOP) {
      stop(this)
      return START_NOT_STICKY
    }
    val raw = intent?.getStringExtra(AlarmStore.EXTRA_ITEM)
    val item = raw?.let { try { AlarmItem.fromJson(JSONObject(it)) } catch (e: Exception) { null } }
      ?: AlarmStore.ringing(this)
    if (item == null) {
      stopSelf()
      return START_NOT_STICKY
    }
    AlarmStore.setRinging(this, item)
    try {
      goForeground(item)
    } catch (e: Exception) {
      // Android refused (e.g. restarted from the background): the app's
      // notifications and its ring screen still take over
      stopSelf()
      return START_NOT_STICKY
    }
    startSound(item.tone)
    startVibration()
    holdWakeLock()
    handler.removeCallbacks(giveUp)
    handler.postDelayed(giveUp, MAX_RING_MS)
    // if the system kills the service, start it again (it re-reads the saved ring)
    return START_STICKY
  }

  private fun goForeground(item: AlarmItem) {
    val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      val ch = NotificationChannel(CHANNEL, "Alarm ringing", NotificationManager.IMPORTANCE_HIGH).apply {
        description = "Shows while a strict alarm is ringing."
        setSound(null, null) // the tone is played by the service itself
        enableVibration(false)
        lockscreenVisibility = Notification.VISIBILITY_PUBLIC
        setBypassDnd(true)
      }
      nm.createNotificationChannel(ch)
    }
    val open = AlarmStore.openAppIntent(this)
    val n = NotificationCompat.Builder(this, CHANNEL)
      .setSmallIcon(smallIcon())
      .setContentTitle(item.title)
      .setContentText(item.body)
      .setCategory(NotificationCompat.CATEGORY_ALARM)
      .setPriority(NotificationCompat.PRIORITY_MAX)
      .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
      .setOngoing(true)
      .setAutoCancel(false)
      .setContentIntent(open)
      .apply { if (open != null) setFullScreenIntent(open, true) }
      .build()
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
      startForeground(NOTIFICATION_ID, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK)
    } else {
      startForeground(NOTIFICATION_ID, n)
    }
  }

  private fun smallIcon(): Int {
    val id = resources.getIdentifier("notification_icon", "drawable", packageName)
    return if (id != 0) id else applicationInfo.icon
  }

  private fun toneUri(tone: String): Uri {
    val name = tone.substringBeforeLast('.').lowercase()
    val id = if (name.isNotEmpty()) resources.getIdentifier(name, "raw", packageName) else 0
    return if (id != 0) Uri.parse("android.resource://$packageName/$id")
    else RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM)
      ?: RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE)
  }

  private fun startSound(tone: String) {
    if (player != null) return
    val attrs = AudioAttributes.Builder()
      .setUsage(AudioAttributes.USAGE_ALARM)
      .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
      .build()
    fun play(uri: Uri): Boolean = try {
      player = MediaPlayer().apply {
        setAudioAttributes(attrs)
        setDataSource(this@AlarmService, uri)
        isLooping = true
        prepare()
        start()
      }
      true
    } catch (e: Exception) {
      player?.release()
      player = null
      false
    }
    if (!play(toneUri(tone))) {
      RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM)?.let { play(it) }
    }
  }

  private fun vibrator(): Vibrator? = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
    (getSystemService(Context.VIBRATOR_MANAGER_SERVICE) as? VibratorManager)?.defaultVibrator
  } else {
    @Suppress("DEPRECATION")
    getSystemService(Context.VIBRATOR_SERVICE) as? Vibrator
  }

  private fun startVibration() {
    val v = vibrator() ?: return
    val pattern = longArrayOf(0, 900, 600)
    try {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
        v.vibrate(VibrationEffect.createWaveform(pattern, 0))
      } else {
        @Suppress("DEPRECATION")
        v.vibrate(pattern, 0)
      }
    } catch (e: Exception) {
      // no vibration
    }
  }

  private fun holdWakeLock() {
    if (wakeLock?.isHeld == true) return
    val pm = getSystemService(Context.POWER_SERVICE) as PowerManager
    wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "familyhub:alarm").apply {
      setReferenceCounted(false)
      acquire(MAX_RING_MS)
    }
  }

  override fun onDestroy() {
    handler.removeCallbacks(giveUp)
    try { player?.stop() } catch (e: Exception) {}
    player?.release()
    player = null
    try { vibrator()?.cancel() } catch (e: Exception) {}
    if (wakeLock?.isHeld == true) wakeLock?.release()
    wakeLock = null
    super.onDestroy()
  }
}
