package be.familyskiquest.app;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.ServiceInfo;
import android.hardware.Sensor;
import android.hardware.SensorEvent;
import android.hardware.SensorEventListener;
import android.hardware.SensorManager;
import android.location.Location;
import android.location.LocationListener;
import android.location.LocationManager;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.HandlerThread;
import android.os.IBinder;
import android.os.PowerManager;
import android.os.SystemClock;
import androidx.core.app.NotificationCompat;
import androidx.core.app.ServiceCompat;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.RandomAccessFile;
import java.nio.charset.StandardCharsets;
import java.util.Locale;

/**
 * Records the whole ski day, screen off or app closed. Every GPS point goes to a file first;
 * the web code reads that file whenever it can, so nothing depends on the screen being on.
 */
public class SkiTrackerService extends Service implements LocationListener, SensorEventListener {
    static final String FINISH = "be.familyskiquest.FINISH";
    private static final String CHANNEL = "ski-day";
    private static final String ALERTS = "ski-alert";
    static final int ID = 7; // ID + 1 is the "something is wrong" notification
    private static final long MAX_MS = 16 * 3600_000L; // forgotten sessions stop by themselves

    static volatile Runnable onFix;
    static volatile boolean running;
    /** restarted by Android and no position since: it may be denied to us without any error */
    static volatile boolean blind;

    private HandlerThread thread;
    private PowerManager.WakeLock lock;
    private volatile String session;
    private volatile double baro = Double.NaN;
    private volatile long baroAt; // when the barometer last spoke

    static File trackFile(Context context, String session) {
        return new File(context.getFilesDir(), "track-" + String.valueOf(session).replaceAll("[^A-Za-z0-9_-]", "") + ".csv");
    }

    static SharedPreferences prefs(Context context) {
        return context.getSharedPreferences("ski", Context.MODE_PRIVATE);
    }

    static void update(Context context, String title, String text) {
        prefs(context).edit().putString("title", title).putString("text", text).apply();
        if (running) context.getSystemService(NotificationManager.class).notify(ID, notification(context));
    }

    private static Notification notification(Context context) {
        NotificationChannel channel = new NotificationChannel(CHANNEL, "Ski day", NotificationManager.IMPORTANCE_LOW);
        channel.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
        context.getSystemService(NotificationManager.class).createNotificationChannel(channel);

        Intent open = new Intent(context, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP);
        int flags = PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT;
        SharedPreferences p = prefs(context);
        String text = p.getString("text", "");
        return new NotificationCompat.Builder(context, CHANNEL)
                .setSmallIcon(R.drawable.ic_stat_ski)
                .setColor(0xFFFF5A14)
                .setContentTitle(p.getString("title", "Ski Quest"))
                .setContentText(text)
                .setStyle(new NotificationCompat.BigTextStyle().bigText(text))
                .setOngoing(true)
                .setOnlyAlertOnce(true)
                .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
                .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
                .setContentIntent(PendingIntent.getActivity(context, 0, open, flags))
                .addAction(0, p.getString("finish", "Finish"), PendingIntent.getActivity(context, 1, new Intent(open).setAction(FINISH), flags))
                .build();
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        SharedPreferences p = prefs(this);
        if (intent != null) {
            String next = intent.getStringExtra("session");
            SharedPreferences.Editor edit = p.edit();
            if (next != null && !next.equals(p.getString("session", null))) edit.putLong("started", System.currentTimeMillis());
            edit.putString("session", next)
                    .putString("title", intent.getStringExtra("title"))
                    .putString("text", intent.getStringExtra("text"))
                    .putString("finish", intent.getStringExtra("finish"))
                    .putString("stopped", intent.getStringExtra("stopped"))
                    .putString("gpsOff", intent.getStringExtra("gpsOff"))
                    .apply();
        }
        // intent is null when Android restarts us after killing the app: carry on with the same day
        String wanted = p.getString("session", null);
        try {
            int type = Build.VERSION.SDK_INT >= 29 ? ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION : 0;
            ServiceCompat.startForeground(this, ID, notification(this), type);
        } catch (Exception e) {
            // already recording: only the refresh was refused, so do not stop what works
            if (running && wanted != null) {
                session = wanted;
                return START_STICKY;
            }
            // Android 14+ may refuse to restart location tracking from the background
            if (wanted != null) tellStopped(this);
            stopSelf();
            return START_NOT_STICKY;
        }
        if (wanted == null) {
            stopSelf();
            return START_NOT_STICKY;
        }
        session = wanted;
        getSystemService(NotificationManager.class).cancel(ID + 1);
        if (!listen()) {
            tellStopped(this);
            stopSelf();
            return START_NOT_STICKY;
        }
        running = true;
        blind = intent == null;
        // still nothing after two minutes: ask for one tap, which starts it again from the screen
        if (blind) new Handler(thread.getLooper()).postDelayed(() -> { if (blind) tellStopped(this); }, 120_000L);
        return START_STICKY;
    }

    /** the day is not over but nothing is being recorded: one tap opens the app, which starts it again */
    static void tellStopped(Context context) {
        alert(context, "stopped", "Tracking stopped. Tap to carry on.");
    }

    /** rings and vibrates: the phone is in a pocket, and a silent line would be seen in the evening */
    private static void alert(Context context, String key, String fallback) {
        try {
            NotificationManager manager = context.getSystemService(NotificationManager.class);
            NotificationChannel channel = new NotificationChannel(ALERTS, "Tracking problems", NotificationManager.IMPORTANCE_HIGH);
            channel.enableVibration(true);
            manager.createNotificationChannel(channel);
            SharedPreferences p = prefs(context);
            String text = p.getString(key, fallback);
            PendingIntent open = PendingIntent.getActivity(context, 2, new Intent(context, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP),
                    PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
            manager.notify(ID + 1, new NotificationCompat.Builder(context, ALERTS)
                    .setSmallIcon(R.drawable.ic_stat_ski)
                    .setContentTitle(p.getString("title", "Ski Quest"))
                    .setContentText(text)
                    .setStyle(new NotificationCompat.BigTextStyle().bigText(text))
                    .setContentIntent(open)
                    .setAutoCancel(true)
                    .build());
        } catch (Exception ignored) {
            // notifications refused: the app notices when it is opened
        }
    }

    /** the phone died or was restarted in the middle of a day: nothing records until the app is opened */
    static void afterReboot(Context context) {
        SharedPreferences p = prefs(context);
        if (p.getString("session", null) != null && System.currentTimeMillis() - p.getLong("started", 0) < MAX_MS) tellStopped(context);
    }

    /** a phone that died while writing leaves half a line: the next point must not be glued to it */
    private void endLastLine() {
        try (RandomAccessFile file = new RandomAccessFile(trackFile(this, session), "rw")) {
            long length = file.length();
            if (length == 0) return;
            file.seek(length - 1);
            if (file.read() != '\n') file.write('\n');
        } catch (IOException ignored) {
            // unreadable: the web code skips lines it cannot understand
        }
    }

    private boolean listen() {
        if (thread != null) return true;
        endLastLine();
        thread = new HandlerThread("ski-gps");
        thread.start();
        try {
            getSystemService(LocationManager.class)
                    .requestLocationUpdates(LocationManager.GPS_PROVIDER, 1000L, 0f, this, thread.getLooper());
        } catch (SecurityException | IllegalArgumentException e) {
            return false;
        }
        SensorManager sensors = getSystemService(SensorManager.class);
        Sensor pressure = sensors.getDefaultSensor(Sensor.TYPE_PRESSURE);
        if (pressure != null) sensors.registerListener(this, pressure, SensorManager.SENSOR_DELAY_NORMAL, new Handler(thread.getLooper()));
        lock = getSystemService(PowerManager.class).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "skiquest:tracking");
        lock.setReferenceCounted(false);
        lock.acquire(MAX_MS);
        return true;
    }

    @Override
    public void onLocationChanged(Location l) {
        if (blind) {
            blind = false;
            getSystemService(NotificationManager.class).cancel(ID + 1);
        }
        String line = String.format(Locale.US, "%d,%.7f,%.7f,%s,%s,%s,%s,%s\n",
                l.getTime(), l.getLatitude(), l.getLongitude(),
                l.hasAccuracy() ? number(l.getAccuracy()) : "",
                l.hasAltitude() ? number(l.getAltitude()) : "",
                l.hasSpeed() ? number(l.getSpeed()) : "",
                l.hasSpeedAccuracy() ? number(l.getSpeedAccuracyMetersPerSecond()) : "",
                // a barometer that stopped talking must not look like flat ground
                Double.isNaN(baro) || SystemClock.elapsedRealtime() - baroAt > 5000 ? "" : number(baro));
        try (FileOutputStream out = new FileOutputStream(trackFile(this, session), true)) {
            out.write(line.getBytes(StandardCharsets.US_ASCII));
        } catch (IOException ignored) {
            // disk full: keep listening, the next point may fit
        }
        Runnable listener = onFix;
        if (listener != null) listener.run();
        if (System.currentTimeMillis() - prefs(this).getLong("started", System.currentTimeMillis()) > MAX_MS) stopSelf();
    }

    private static String number(double value) {
        return String.format(Locale.US, "%.2f", value);
    }

    @Override
    public void onSensorChanged(SensorEvent event) {
        double height = SensorManager.getAltitude(SensorManager.PRESSURE_STANDARD_ATMOSPHERE, event.values[0]);
        long now = SystemClock.elapsedRealtime();
        baro = Double.isNaN(baro) || now - baroAt > 5000 ? height : baro * 0.85 + height * 0.15;
        baroAt = now;
    }

    @Override
    public void onAccuracyChanged(Sensor sensor, int accuracy) {}

    @Override
    public void onProviderEnabled(String provider) {
        if (LocationManager.GPS_PROVIDER.equals(provider)) getSystemService(NotificationManager.class).cancel(ID + 1);
    }

    @Override
    public void onProviderDisabled(String provider) {
        // location switched off (a button pressed in the pocket, a battery saver): no error, just no more points
        if (LocationManager.GPS_PROVIDER.equals(provider)) alert(this, "gpsOff", "Location is off. Turn it on, or your day is not recorded.");
    }

    @Override
    public void onStatusChanged(String provider, int status, Bundle extras) {}

    @Override
    public void onDestroy() {
        running = false;
        getSystemService(LocationManager.class).removeUpdates(this);
        getSystemService(SensorManager.class).unregisterListener(this);
        if (thread != null) thread.quitSafely();
        thread = null;
        if (lock != null && lock.isHeld()) lock.release();
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
