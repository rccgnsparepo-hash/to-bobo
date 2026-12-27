package com.faratech.faraflick;

import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.content.Context;
import android.graphics.Color;
import android.os.Build;

/**
 * Single source of truth for Flick's Android notification channels.
 * Safe to call repeatedly on app start, boot recovery, and before showing any notification.
 */
public final class FlickNotificationChannels {
    public static final String CHANNEL_MESSAGES = "messages";
    public static final String CHANNEL_CALLS = "calls";
    public static final String CHANNEL_SOCIAL = "social";
    public static final String CHANNEL_ACCOUNT = "account";
    public static final String CHANNEL_UPLOADS = "uploads";
    public static final String CHANNEL_BACKGROUND_STATUS = "background_activity";

    private FlickNotificationChannels() {}

    public static void ensureAll(Context context) {
        if (context == null || Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        try {
            NotificationManager nm = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm == null) return;

            int accent = Color.parseColor("#C5E863");

            createIfMissing(
                nm,
                CHANNEL_MESSAGES,
                context.getString(R.string.channel_messages_name),
                context.getString(R.string.channel_messages_desc),
                NotificationManager.IMPORTANCE_HIGH,
                true,
                true,
                accent
            );

            createIfMissing(
                nm,
                CHANNEL_CALLS,
                context.getString(R.string.channel_calls_name),
                context.getString(R.string.channel_calls_desc),
                NotificationManager.IMPORTANCE_HIGH,
                true,
                true,
                accent
            );

            createIfMissing(
                nm,
                CHANNEL_SOCIAL,
                context.getString(R.string.channel_social_name),
                context.getString(R.string.channel_social_desc),
                NotificationManager.IMPORTANCE_DEFAULT,
                true,
                true,
                accent
            );

            createIfMissing(
                nm,
                CHANNEL_ACCOUNT,
                context.getString(R.string.channel_account_name),
                context.getString(R.string.channel_account_desc),
                NotificationManager.IMPORTANCE_DEFAULT,
                true,
                false,
                accent
            );

            createIfMissing(
                nm,
                CHANNEL_UPLOADS,
                context.getString(R.string.channel_uploads_name),
                context.getString(R.string.channel_uploads_desc),
                NotificationManager.IMPORTANCE_LOW,
                false,
                false,
                accent
            );

            NotificationChannel bgStatus = nm.getNotificationChannel(CHANNEL_BACKGROUND_STATUS);
            if (bgStatus == null) {
                bgStatus = new NotificationChannel(
                    CHANNEL_BACKGROUND_STATUS,
                    context.getString(R.string.faratech_services_channel),
                    NotificationManager.IMPORTANCE_MIN
                );
                bgStatus.setDescription(context.getString(R.string.faratech_services_desc));
                bgStatus.setShowBadge(false);
                bgStatus.enableLights(false);
                bgStatus.enableVibration(false);
                bgStatus.setSound(null, null);
                nm.createNotificationChannel(bgStatus);
            }
        } catch (Throwable ignored) {}
    }

    private static void createIfMissing(
        NotificationManager nm,
        String id,
        String name,
        String desc,
        int importance,
        boolean showBadge,
        boolean vibrate,
        int lightColor
    ) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        if (nm.getNotificationChannel(id) != null) return;
        NotificationChannel ch = new NotificationChannel(id, name, importance);
        ch.setDescription(desc);
        ch.setShowBadge(showBadge);
        ch.enableVibration(vibrate);
        ch.enableLights(true);
        ch.setLightColor(lightColor);
        nm.createNotificationChannel(ch);
    }
}
