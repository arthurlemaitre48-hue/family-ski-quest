package be.familyskiquest.app;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/** A flat or frozen battery in the middle of the day: once the phone is back, say that recording has stopped. */
public class SkiBootReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context context, Intent intent) {
        if (Intent.ACTION_BOOT_COMPLETED.equals(intent.getAction())) SkiTrackerService.afterReboot(context);
    }
}
