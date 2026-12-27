package com.faratech.faraflick;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.util.Log;
import java.lang.reflect.Method;

/**
 * Starts Faratech Services and keeps Flick's push delivery alive across device reboots
 * and APK updates. Re-checks OneSignal initialization safely via reflection so it never
 * crashes if optional push credentials are absent.
 */
public class FlickBootReceiver extends BroadcastReceiver {
    private static final String TAG = "FlickBootReceiver";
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
            Log.i(TAG, "Starting Faratech Services on action: " + action);
            Context appCtx = context.getApplicationContext();
            FaratechServices.startSafely(appCtx);
            try {
                Class<?> osClass = Class.forName("com.onesignal.OneSignal");

                // Cold reboot process: initialize OneSignal context before re-opting subscription
                try {
                    Method initMethod = osClass.getMethod("initWithContext", Context.class, String.class);
                    initMethod.invoke(null, appCtx, ONESIGNAL_APP_ID);
                } catch (Throwable ignored) {
                    try {
                        Method initOnlyCtx = osClass.getMethod("initWithContext", Context.class);
                        initOnlyCtx.invoke(null, appCtx);
                    } catch (Throwable ignoredInner) {}
                }

                // Re-opt-in OneSignal push subscription via reflection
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
