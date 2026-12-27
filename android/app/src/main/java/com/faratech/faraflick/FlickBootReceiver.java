package com.faratech.faraflick;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.util.Log;
import java.lang.reflect.Method;

/**
 * Permitted boot & package-update recovery receiver for Flick.
 * Strictly honors Android 12–15+ background restrictions:
 * - Does NOT attempt to launch prohibited foreground services at boot.
 * - Ensures notification channels exist.
 * - Reschedules deferred WorkManager sync (only if signed in and enabled).
 * - Safely re-checks push subscription opt-in via reflection.
 */
public class FlickBootReceiver extends BroadcastReceiver {
    private static final String TAG = "FlickBootReceiver";
    private static final String BG_PREFS = "flick_background_prefs";
    private static final String ONESIGNAL_APP_ID = "050ecfbd-c43d-453d-a578-2f3ece4649ea";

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

            if (loggedIn && syncEnabled) {
                FlickSyncWorker.schedulePeriodicSync(appCtx, dataSaving);
                FlickSyncWorker.enqueueImmediateSync(appCtx, "boot_recovery", dataSaving);
            } else {
                FlickSyncWorker.cancelAll(appCtx);
            }

            if (loggedIn) {
                try {
                    Class<?> osClass = Class.forName("com.onesignal.OneSignal");
                    try {
                        Method initMethod = osClass.getMethod("initWithContext", Context.class, String.class);
                        initMethod.invoke(null, appCtx, ONESIGNAL_APP_ID);
                    } catch (Throwable ignored) {
                        try {
                            Method initOnlyCtx = osClass.getMethod("initWithContext", Context.class);
                            initOnlyCtx.invoke(null, appCtx);
                        } catch (Throwable ignoredInner) {}
                    }

                    Method getUser = osClass.getMethod("getUser");
                    Object user = getUser.invoke(null);
                    if (user != null) {
                        Method getPushSub = user.getClass().getMethod("getPushSubscription");
                        Object pushSub = getPushSub.invoke(user);
                        if (pushSub != null) {
                            Method optIn = pushSub.getClass().getMethod("optIn");
                            optIn.invoke(pushSub);
                        }
                    }
                } catch (Throwable ignored) {
                    // Safe no-op if OneSignal SDK is not linked in this build
                }
            }
        }
    }
}
