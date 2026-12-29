package com.faratech.flick;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.util.Log;

/**
 * Permitted boot & package-update recovery receiver for Flick.
 * Strictly honors Android 12–15+ background restrictions:
 * - Does NOT attempt to launch prohibited foreground services at boot.
 * - Ensures notification channels exist.
 * - Reschedules deferred WorkManager sync (only if signed in and enabled).
 * - Safely re-checks push subscription opt-in via FlickOneSignalManager.
 */
public class FlickBootReceiver extends BroadcastReceiver {
    private static final String TAG = "FlickBootReceiver";
    private static final String BG_PREFS = "flick_background_prefs";

    @Override
    public void onReceive(Context context, Intent intent) {
        if (context == null || intent == null || intent.getAction() == null) return;
        String action = intent.getAction();
        if (
            Intent.ACTION_BOOT_COMPLETED.equals(action) ||
            Intent.ACTION_MY_PACKAGE_REPLACED.equals(action) ||
            "android.intent.action.QUICKBOOT_POWERON".equals(action)
        ) {
            Log.i(TAG, "Boot/update recovery on action: " + action);
            Context appCtx = context.getApplicationContext();

            FlickNotificationChannels.ensureAll(appCtx);

            SharedPreferences prefs = appCtx.getSharedPreferences(BG_PREFS, Context.MODE_PRIVATE);
            boolean loggedIn = prefs.getBoolean("userLoggedIn", false);
            boolean syncEnabled = prefs.getBoolean("backgroundSyncEnabled", true);
            boolean dataSaving = prefs.getBoolean("dataSavingMode", false);

            if (loggedIn) {
                FlickOneSignalManager.ensureBootOptIn(appCtx);
            }

            if (loggedIn && syncEnabled) {
                FlickSyncWorker.schedulePeriodicSync(appCtx, dataSaving);
                FlickSyncWorker.enqueueImmediateSync(appCtx, "boot_recovery", dataSaving);
            } else {
                FlickSyncWorker.cancelAll(appCtx);
            }
        }
    }
}
