package io.github.nicobaldelli.gymrutina.wear

import android.Manifest
import android.annotation.SuppressLint
import android.app.AlarmManager
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.media.AudioAttributes
import android.os.Build
import android.os.PowerManager
import android.os.SystemClock
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import androidx.wear.ongoing.OngoingActivity
import androidx.wear.ongoing.Status

/** Estado del timer y lista de recientes, guardados en el reloj. */
object TimerStore {
    private const val PREFS = "timer"
    private const val K_END = "endWall"
    private const val K_TOTAL = "totalSec"
    private const val K_RECENTS = "recents"
    private const val MAX_RECENTS = 10
    private const val DEFAULT_RECENTS = "100" // 1:40, el descanso por defecto de la app

    private fun prefs(ctx: Context) =
        ctx.applicationContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

    /** Momento (reloj de pared, ms) en que termina el timer; 0 si no hay ninguno. */
    fun endWall(ctx: Context): Long = prefs(ctx).getLong(K_END, 0L)
    fun totalSec(ctx: Context): Int = prefs(ctx).getInt(K_TOTAL, 0)
    fun isRunning(ctx: Context): Boolean = endWall(ctx) > System.currentTimeMillis()

    fun set(ctx: Context, endWall: Long, totalSec: Int) {
        prefs(ctx).edit().putLong(K_END, endWall).putInt(K_TOTAL, totalSec).apply()
    }

    fun clear(ctx: Context) {
        prefs(ctx).edit().remove(K_END).remove(K_TOTAL).apply()
    }

    /** Duraciones usadas, en segundos: la más reciente primero. */
    fun recents(ctx: Context): List<Int> =
        (prefs(ctx).getString(K_RECENTS, DEFAULT_RECENTS) ?: DEFAULT_RECENTS)
            .split(',').mapNotNull { it.trim().toIntOrNull() }.filter { it > 0 }

    fun pushRecent(ctx: Context, sec: Int) {
        val list = (listOf(sec) + recents(ctx).filter { it != sec }).take(MAX_RECENTS)
        prefs(ctx).edit().putString(K_RECENTS, list.joinToString(",")).apply()
    }
}

/** Arranca, alarga y cancela el timer. La cuenta final la hace [TimerReceiver]. */
object TimerController {
    private const val REQ_ALARM = 1
    private const val WARN_MS = 5000L // los últimos 5 segundos vibran de a uno

    fun start(ctx: Context, totalSec: Int) {
        val c = ctx.applicationContext
        TimerStore.pushRecent(c, totalSec)
        schedule(c, System.currentTimeMillis() + totalSec * 1000L, totalSec)
    }

    fun addSeconds(ctx: Context, delta: Int) {
        val c = ctx.applicationContext
        val end = TimerStore.endWall(c)
        if (end <= System.currentTimeMillis()) return
        schedule(c, end + delta * 1000L, TimerStore.totalSec(c) + delta)
    }

    fun cancel(ctx: Context) {
        val c = ctx.applicationContext
        c.getSystemService(AlarmManager::class.java).cancel(alarmIntent(c))
        TimerStore.clear(c)
        TimerNotifier.clearOngoing(c)
    }

    private fun schedule(c: Context, endWall: Long, totalSec: Int) {
        TimerStore.set(c, endWall, totalSec)
        val am = c.getSystemService(AlarmManager::class.java)
        val fireAt = maxOf(System.currentTimeMillis(), endWall - WARN_MS)
        val show = PendingIntent.getActivity(
            c, 0, Intent(c, MainActivity::class.java),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
        )
        try {
            // setAlarmClock es la única alarma que Android nunca atrasa, ni con la pantalla apagada
            am.setAlarmClock(AlarmManager.AlarmClockInfo(fireAt, show), alarmIntent(c))
        } catch (e: SecurityException) {
            am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, fireAt, alarmIntent(c))
        }
        TimerNotifier.showOngoing(c, endWall)
    }

    private fun alarmIntent(c: Context): PendingIntent = PendingIntent.getBroadcast(
        c, REQ_ALARM, Intent(c, TimerReceiver::class.java),
        PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
    )
}

/** Vibraciones como las del timer del reloj: toque corto por segundo y aviso fuerte al final. */
object Haptics {
    private val alarmAttrs: AudioAttributes = AudioAttributes.Builder()
        .setUsage(AudioAttributes.USAGE_ALARM)
        .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
        .build()

    private fun vibrator(c: Context): Vibrator =
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            c.getSystemService(VibratorManager::class.java).defaultVibrator
        } else {
            @Suppress("DEPRECATION")
            c.getSystemService(Context.VIBRATOR_SERVICE) as Vibrator
        }

    @Suppress("DEPRECATION")
    fun tick(c: Context) {
        vibrator(c).vibrate(VibrationEffect.createOneShot(70L, 90), alarmAttrs)
    }

    @Suppress("DEPRECATION")
    fun finish(c: Context) {
        val timings = longArrayOf(0L, 600L, 180L, 600L, 180L, 900L)
        val strength = intArrayOf(0, 255, 0, 255, 0, 255)
        vibrator(c).vibrate(VibrationEffect.createWaveform(timings, strength, -1), alarmAttrs)
    }
}

/**
 * Se despierta 5 segundos antes del final (aunque la pantalla esté apagada),
 * vibra suave una vez por segundo y fuerte al llegar a cero.
 */
class TimerReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val c = context.applicationContext
        val end = TimerStore.endWall(c)
        if (end <= 0L) return
        val pending = goAsync()
        val wakeLock = c.getSystemService(PowerManager::class.java)
            .newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "gymrutina:timer")
        wakeLock.acquire(9000L)
        Thread {
            try {
                countdown(c, end)
            } catch (e: InterruptedException) {
                // nada: se cortó la espera
            } finally {
                if (wakeLock.isHeld) wakeLock.release()
                pending.finish()
            }
        }.start()
    }

    private fun countdown(c: Context, end: Long) {
        for (s in 5 downTo 1) {
            val wait = end - s * 1000L - System.currentTimeMillis()
            if (wait < -200L) continue // ese segundo ya pasó
            if (wait > 0L) Thread.sleep(wait)
            if (TimerStore.endWall(c) != end) return // lo cancelaron o lo alargaron
            Haptics.tick(c)
        }
        val wait = end - System.currentTimeMillis()
        if (wait > 0L) Thread.sleep(wait)
        if (TimerStore.endWall(c) != end) return
        Haptics.finish(c)
        TimerStore.clear(c)
        TimerNotifier.showFinished(c)
    }
}

/** Aviso fijo mientras corre el timer (permite volver a él desde la esfera) y aviso al terminar. */
object TimerNotifier {
    private const val CH_RUN = "timer_run"
    private const val CH_DONE = "timer_done"
    private const val ID_RUN = 1
    private const val ID_DONE = 2

    private fun ensureChannels(c: Context) {
        val nm = c.getSystemService(NotificationManager::class.java)
        nm.createNotificationChannel(
            NotificationChannel(CH_RUN, "Descanso en curso", NotificationManager.IMPORTANCE_LOW)
        )
        nm.createNotificationChannel(
            NotificationChannel(CH_DONE, "Descanso terminado", NotificationManager.IMPORTANCE_HIGH).apply {
                enableVibration(false) // la vibración la maneja Haptics
                setSound(null, null)
            }
        )
    }

    private fun canNotify(c: Context): Boolean =
        Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU ||
            ContextCompat.checkSelfPermission(c, Manifest.permission.POST_NOTIFICATIONS) ==
            PackageManager.PERMISSION_GRANTED

    private fun openApp(c: Context): PendingIntent = PendingIntent.getActivity(
        c, 0,
        Intent(c, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP),
        PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
    )

    @SuppressLint("MissingPermission")
    fun showOngoing(c: Context, endWall: Long) {
        if (!canNotify(c)) return
        ensureChannels(c)
        val builder = NotificationCompat.Builder(c, CH_RUN)
            .setSmallIcon(R.drawable.ic_timer)
            .setContentTitle("Descanso")
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setCategory(NotificationCompat.CATEGORY_STOPWATCH)
            .setContentIntent(openApp(c))
            .setUsesChronometer(true)
            .setChronometerCountDown(true)
            .setWhen(endWall)
        val endElapsed = SystemClock.elapsedRealtime() + (endWall - System.currentTimeMillis())
        val status = Status.Builder()
            .addTemplate("#time#")
            .addPart("time", Status.TimerPart(endElapsed))
            .build()
        OngoingActivity.Builder(c, ID_RUN, builder)
            .setStaticIcon(R.drawable.ic_timer)
            .setTouchIntent(openApp(c))
            .setStatus(status)
            .build()
            .apply(c)
        NotificationManagerCompat.from(c).notify(ID_RUN, builder.build())
    }

    fun clearOngoing(c: Context) {
        NotificationManagerCompat.from(c).cancel(ID_RUN)
    }

    @SuppressLint("MissingPermission")
    fun showFinished(c: Context) {
        clearOngoing(c)
        if (!canNotify(c)) return
        ensureChannels(c)
        val n = NotificationCompat.Builder(c, CH_DONE)
            .setSmallIcon(R.drawable.ic_timer)
            .setContentTitle("Descanso terminado")
            .setContentText("A la siguiente serie")
            .setAutoCancel(true)
            .setTimeoutAfter(15000L)
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setContentIntent(openApp(c))
            .build()
        NotificationManagerCompat.from(c).notify(ID_DONE, n)
    }
}

fun formatTime(totalSec: Int): String {
    val s = if (totalSec < 0) 0 else totalSec
    return "%d:%02d".format(s / 60, s % 60)
}
