package com.faratech.flick;

import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.os.Build;

/**
 * Persists user-dismissed/unpinned Android Live Update keys in SharedPreferences
 * so subsequent "update" pushes never resurrect a notification the user rejected.
 */
public final class LiveUpdateState {
    private static final String PREFS_NAME = "flick_live_update_state";

    private LiveUpdateState() {}

    private static android.content.SharedPreferences prefs(Context context) {
        return context.getApplicationContext().getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
    }

    public static void markDismissed(Context context, String key) {
        if (context == null || key == null || key.isEmpty()) return;
        try {
            prefs(context).edit().putBoolean(key, true).apply();
        } catch (Throwable ignored) {}
    }

    public static void clearDismissed(Context context, String key) {
        if (context == null || key == null || key.isEmpty()) return;
        try {
            prefs(context).edit().remove(key).apply();
        } catch (Throwable ignored) {}
    }

    public static boolean isDismissed(Context context, String key) {
        if (context == null || key == null || key.isEmpty()) return false;
        try {
            return prefs(context).getBoolean(key, false);
        } catch (Throwable ignored) {
            return false;
        }
    }

    /** Single immutable PendingIntent used for both swipe-away (deleteIntent) and the Unpin action. */
    public static PendingIntent dismissIntent(Context context, String key, int notificationId) {
        Intent intent = new Intent(context, LiveUpdateDismissReceiver.class)
            .setAction(LiveUpdateDismissReceiver.ACTION_DISMISSED)
            .putExtra(LiveUpdateDismissReceiver.EXTRA_KEY, key)
            .putExtra(LiveUpdateDismissReceiver.EXTRA_NOTIFICATION_ID, notificationId);

        int flags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            flags |= PendingIntent.FLAG_IMMUTABLE;
        }
        return PendingIntent.getBroadcast(context, notificationId, intent, flags);
    }
}
