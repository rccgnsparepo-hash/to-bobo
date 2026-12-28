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
    public static final String CHANNEL_LIKES = "likes";
    public static final String CHANNEL_POSTS = "posts";
    public static final String CHANNEL_STORIES = "stories";
    public static final String CHANNEL_NEWS = "news";
    public static final String CHANNEL_TYPING = "typing";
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
                CHANNEL_LIKES,
                context.getString(R.string.channel_likes_name),
                context.getString(R.string.channel_likes_desc),
                NotificationManager.IMPORTANCE_DEFAULT,
                true,
                false,
                accent
            );

            createIfMissing(
                nm,
                CHANNEL_POSTS,
                context.getString(R.string.channel_posts_name),
                context.getString(R.string.channel_posts_desc),
                NotificationManager.IMPORTANCE_DEFAULT,
                true,
                true,
                accent
            );

            createIfMissing(
                nm,
                CHANNEL_STORIES,
                context.getString(R.string.channel_stories_name),
                context.getString(R.string.channel_stories_desc),
                NotificationManager.IMPORTANCE_DEFAULT,
                true,
                true,
                accent
            );

            createIfMissing(
                nm,
                CHANNEL_NEWS,
                context.getString(R.string.channel_news_name),
                context.getString(R.string.channel_news_desc),
                NotificationManager.IMPORTANCE_HIGH,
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

            NotificationChannel typing = nm.getNotificationChannel(CHANNEL_TYPING);
            if (typing == null) {
                typing = new NotificationChannel(
                    CHANNEL_TYPING,
                    context.getString(R.string.channel_typing_name),
                    NotificationManager.IMPORTANCE_LOW
                );
                typing.setDescription(context.getString(R.string.channel_typing_desc));
                typing.setShowBadge(false);
                typing.enableLights(false);
                typing.enableVibration(false);
                typing.setSound(null, null);
                nm.createNotificationChannel(typing);
            }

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
