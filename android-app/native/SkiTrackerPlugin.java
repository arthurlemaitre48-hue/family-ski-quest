package be.familyskiquest.app;

import android.Manifest;
import android.app.NotificationManager;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.PowerManager;
import android.provider.Settings;
import androidx.core.content.ContextCompat;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import java.io.File;
import java.io.IOException;
import java.io.RandomAccessFile;
import java.nio.charset.StandardCharsets;

@CapacitorPlugin(name = "SkiTracker", permissions = {
        @Permission(alias = "location", strings = { Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION }),
        @Permission(alias = "notifications", strings = { "android.permission.POST_NOTIFICATIONS" })
})
public class SkiTrackerPlugin extends Plugin {
    private boolean finishAsked;
    private boolean askedNotifications;

    @Override
    public void load() {
        SkiTrackerService.onFix = () -> notifyListeners("fix", new JSObject());
        finishAsked = isFinish(getActivity().getIntent());
    }

    @Override
    protected void handleOnDestroy() {
        SkiTrackerService.onFix = null; // the window is gone, the service carries on without it
        super.handleOnDestroy();
    }

    @Override
    protected void handleOnNewIntent(Intent intent) {
        super.handleOnNewIntent(intent);
        if (isFinish(intent)) notifyListeners("finish", new JSObject(), true);
    }

    private static boolean isFinish(Intent intent) {
        return intent != null && SkiTrackerService.FINISH.equals(intent.getAction());
    }

    @PluginMethod
    public void start(PluginCall call) {
        if (getPermissionState("location") != PermissionState.GRANTED) {
            requestPermissionForAlias("location", call, "locationAsked");
        } else if (Build.VERSION.SDK_INT >= 33 && !askedNotifications && getPermissionState("notifications") != PermissionState.GRANTED) {
            askedNotifications = true;
            requestPermissionForAlias("notifications", call, "notificationsAsked");
        } else {
            launch(call);
        }
    }

    @PermissionCallback
    private void locationAsked(PluginCall call) {
        if (getPermissionState("location") != PermissionState.GRANTED) call.reject("Precise location refused", "DENIED");
        else start(call);
    }

    @PermissionCallback
    private void notificationsAsked(PluginCall call) {
        launch(call); // tracking works without the notification being visible
    }

    private void launch(PluginCall call) {
        Intent intent = new Intent(getContext(), SkiTrackerService.class)
                .putExtra("session", call.getString("session"))
                .putExtra("title", call.getString("title", "Ski Quest"))
                .putExtra("text", call.getString("text", ""))
                .putExtra("finish", call.getString("finish", "Finish"))
                .putExtra("stopped", call.getString("stopped", "Tracking stopped. Tap to carry on."))
                .putExtra("gpsOff", call.getString("gpsOff", "Location is off. Turn it on, or your day is not recorded."));
        try {
            ContextCompat.startForegroundService(getContext(), intent);
            call.resolve();
        } catch (Exception e) {
            call.reject(e.getMessage());
        }
    }

    @PluginMethod
    public void stop(PluginCall call) {
        SkiTrackerService.prefs(getContext()).edit().remove("session").apply();
        getContext().stopService(new Intent(getContext(), SkiTrackerService.class));
        getContext().getSystemService(NotificationManager.class).cancel(SkiTrackerService.ID + 1); // no warning about a finished day
        call.resolve();
    }

    /** points recorded since byte `offset`, at most 64 kB at a time */
    @PluginMethod
    public void read(PluginCall call) {
        File file = SkiTrackerService.trackFile(getContext(), call.getString("session"));
        long from = Math.max(0, call.getInt("offset", 0));
        JSObject result = new JSObject();
        result.put("text", "");
        result.put("offset", from);
        result.put("more", false);
        if (file.exists()) {
            try (RandomAccessFile in = new RandomAccessFile(file, "r")) {
                long length = in.length();
                if (from > length) from = 0;
                int size = (int) Math.min(length - from, 65536);
                byte[] bytes = new byte[size];
                in.seek(from);
                in.readFully(bytes);
                int end = size;
                while (end > 0 && bytes[end - 1] != '\n') end--; // only whole lines
                result.put("text", new String(bytes, 0, end, StandardCharsets.US_ASCII));
                result.put("offset", from + end);
                result.put("more", end > 0 && from + size < length);
            } catch (IOException e) {
                call.reject(e.getMessage());
                return;
            }
        }
        call.resolve(result);
    }

    @PluginMethod
    public void clear(PluginCall call) {
        SkiTrackerService.trackFile(getContext(), call.getString("session")).delete();
        call.resolve();
    }

    @PluginMethod
    public void update(PluginCall call) {
        SkiTrackerService.update(getContext(), call.getString("title", "Ski Quest"), call.getString("text", ""));
        call.resolve();
    }

    @PluginMethod
    public void status(PluginCall call) {
        PowerManager power = getContext().getSystemService(PowerManager.class);
        JSObject result = new JSObject();
        result.put("recording", SkiTrackerService.running && !SkiTrackerService.blind);
        result.put("restricted", !power.isIgnoringBatteryOptimizations(getContext().getPackageName()));
        result.put("finish", finishAsked);
        finishAsked = false;
        call.resolve(result);
    }

    /** opens Android's own question, so the phone does not put the app to sleep */
    @PluginMethod
    public void askBattery(PluginCall call) {
        try {
            getActivity().startActivity(new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS,
                    Uri.parse("package:" + getContext().getPackageName())));
            call.resolve();
        } catch (Exception e) {
            call.reject(e.getMessage());
        }
    }
}
