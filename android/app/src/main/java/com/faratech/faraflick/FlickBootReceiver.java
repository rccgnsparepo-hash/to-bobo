package com.faratech.faraflick;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.util.Log;
import java.lang.reflect.Method;

/**
 * Keeps Flick's push delivery alive across device reboots and APK updates.
 * Re-checks OneSignal initialization safely via reflection so it never crashes
 * if optional push credentials are absent.
 */
public class FlickBootReceiver extends BroadcastReceiver {
    private static final String TAG = "FlickBootReceiver";

    @Override
    public void onReceive(Context context, Intent intent) {
        if (intent == null || intent.getAction() == null) return;
        String action = intent.getAction();
        if (
            Intent.ACTION_BOOT_COMPLETED.equals(action) ||
            Intent.ACTION_MY_PACKAGE_REPLACED.equals(action) ||
            "android.intent.action.QUICKBOOT_POWERON".equals(action)
        ) {
            Log.i(TAG, "Push readiness wake on action: " + action);
            try {
                // Re-opt-in OneSignal push subscription via reflection if SDK is present
                Class<?> osClass = Class.forName("com.onesignal.OneSignal");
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
                // Safe no-op if OneSignal has not been initialized yet in this process
            }
        }
    }
}
