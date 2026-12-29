package com.faratech.flick;

import android.app.NotificationManager;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import androidx.annotation.Keep;

/**
 * Handles swipe-away (deleteIntent) and "Unpin" action taps on Android Live Updates.
 * Marks the Live Update key as dismissed so future update pushes do not resurrect it.
 */
@Keep
public class LiveUpdateDismissReceiver extends BroadcastReceiver {
    public static final String ACTION_DISMISSED = "com.faratech.flick.LIVE_UPDATE_DISMISSED";
    public static final String EXTRA_KEY = "live_update_key";
    public static final String EXTRA_NOTIFICATION_ID = "live_update_notification_id";

    @Override
    public void onReceive(Context context, Intent intent) {
        if (context == null || intent == null) return;
        String key = intent.getStringExtra(EXTRA_KEY);
        if (key == null || key.isEmpty()) return;

        LiveUpdateState.markDismissed(context, key);

        int notificationId = intent.getIntExtra(EXTRA_NOTIFICATION_ID, -1);
        if (notificationId != -1) {
            try {
                NotificationManager nm = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
                if (nm != null) {
                    nm.cancel(notificationId);
                }
            } catch (Throwable ignored) {}
        }
    }
}
