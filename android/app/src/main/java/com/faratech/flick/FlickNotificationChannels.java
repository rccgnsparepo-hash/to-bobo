package com.faratech.flick;

import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.content.ContentResolver;
import android.content.Context;
import android.graphics.Color;
import android.media.AudioAttributes;
import android.net.Uri;
import android.os.Build;
import android.util.Log;

/**
 * Single source of truth for Flick's Android notification channels and custom native sounds.
 * Safe to call repeatedly on app start, boot recovery, and before showing any notification.
 *
 * NOTE: Android permanently locks a NotificationChannel's sound once created on a device.
 * Channels use the "_v2" suffix so existing installs immediately switch from the default
 * system sound to Flick's custom sound resources in res/raw/, while legacy v1 channels
 * are deleted to keep Android Notification Settings clean.
 */
public final class FlickNotificationChannels {
    private static final String TAG = "FlickChannels";

    public static final String CHANNEL_MESSAGES = "messages_v2";
    public static final String CHANNEL_CALLS = "calls_v2";
    public static final String CHANNEL_CALLS_ALERT = "calls_incoming_v3";
    public static final String CHANNEL_SOCIAL = "social_v2";
    public static final String CHANNEL_ACCOUNT = "account_v2";
    public static final String CHANNEL_LIKES = "likes_v2";
    public static final String CHANNEL_POSTS = "posts_v2";
    public static final String CHANNEL_STORIES = "stories_v2";
    public static final String CHANNEL_NEWS = "news_v2";
    public static final String CHANNEL_MUSIC = "music_v2";
    public static final String CHANNEL_UPDATES = "updates_v2";
    public static final String CHANNEL_MTU_SPACE = "mtu_space_v2";
    public static final String CHANNEL_UPLOADS = "uploads";
    public static final String CHANNEL_LIVE_UPDATES = "live_updates_v2";
    public static final String CHANNEL_MUSIC_PLAYBACK = "music_playback";
    public static final String CHANNEL_BACKGROUND_STATUS = "background_activity";

    private static final String[] LEGACY_CHANNELS = {
        "messages",
        "calls",
        "social",
        "likes",
        "posts",
        "stories",
        "news",
        "account",
        "live_updates_v1",
        "typing"
    };

    private static final String SOUND_MESSAGE = "flick_message";
    private static final String SOUND_SOCIAL = "flick_social";
    private static final String SOUND_NOTIFY = "flick_notify";
    private static final String SOUND_CALL = "flick_call";

    private FlickNotificationChannels() {}

    public static void ensureAll(Context context) {
        if (context == null || Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        try {
            NotificationManager nm = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm == null) return;

            // Remove legacy v1 channels that were locked to the generic Android default sound.
            for (String legacyId : LEGACY_CHANNELS) {
                try {
                    if (nm.getNotificationChannel(legacyId) != null) {
                        nm.deleteNotificationChannel(legacyId);
                    }
                } catch (Throwable ignored) {}
            }

            int accent = Color.parseColor("#C5E863");

            createIfMissing(
                context,
                nm,
                CHANNEL_MESSAGES,
                context.getString(R.string.channel_messages_name),
                context.getString(R.string.channel_messages_desc),
                NotificationManager.IMPORTANCE_HIGH,
                true,
                true,
                accent,
                SOUND_MESSAGE,
                false
            );

            createIfMissing(
                context,
                nm,
                CHANNEL_CALLS,
                context.getString(R.string.channel_calls_name),
                context.getString(R.string.channel_calls_desc),
                NotificationManager.IMPORTANCE_HIGH,
                true,
                true,
                accent,
                SOUND_CALL,
                true
            );

            // Dedicated high-importance silent channel for CallStyle incoming pop-ups:
            // FlickCallManager plays a single controlled MediaPlayer ringtone + distinct
            // voice/video vibration waveform so Android never doubles the sound or vibration.
            if (nm.getNotificationChannel(CHANNEL_CALLS_ALERT) == null) {
                NotificationChannel callAlert = new NotificationChannel(
                    CHANNEL_CALLS_ALERT,
                    "Incoming Calls (Full-Screen)",
                    NotificationManager.IMPORTANCE_HIGH
                );
                callAlert.setDescription("High-priority incoming voice and video call alerts with custom ringtone and vibration controls.");
                callAlert.setShowBadge(true);
                callAlert.enableVibration(false);
                callAlert.setSound(null, null);
                callAlert.enableLights(true);
                callAlert.setLightColor(accent);
                callAlert.setLockscreenVisibility(android.app.Notification.VISIBILITY_PUBLIC);
                callAlert.setBypassDnd(true);
                nm.createNotificationChannel(callAlert);
            }

            createIfMissing(
                context,
                nm,
                CHANNEL_SOCIAL,
                context.getString(R.string.channel_social_name),
                context.getString(R.string.channel_social_desc),
                NotificationManager.IMPORTANCE_DEFAULT,
                true,
                true,
                accent,
                SOUND_SOCIAL,
                false
            );

            createIfMissing(
                context,
                nm,
                CHANNEL_LIKES,
                context.getString(R.string.channel_likes_name),
                context.getString(R.string.channel_likes_desc),
                NotificationManager.IMPORTANCE_DEFAULT,
                true,
                false,
                accent,
                SOUND_SOCIAL,
                false
            );

            createIfMissing(
                context,
                nm,
                CHANNEL_POSTS,
                context.getString(R.string.channel_posts_name),
                context.getString(R.string.channel_posts_desc),
                NotificationManager.IMPORTANCE_DEFAULT,
                true,
                true,
                accent,
                SOUND_SOCIAL,
                false
            );

            createIfMissing(
                context,
                nm,
                CHANNEL_STORIES,
                context.getString(R.string.channel_stories_name),
                context.getString(R.string.channel_stories_desc),
                NotificationManager.IMPORTANCE_DEFAULT,
                true,
                true,
                accent,
                SOUND_SOCIAL,
                false
            );

            createIfMissing(
                context,
                nm,
                CHANNEL_NEWS,
                context.getString(R.string.channel_news_name),
                context.getString(R.string.channel_news_desc),
                NotificationManager.IMPORTANCE_HIGH,
                true,
                true,
                accent,
                SOUND_NOTIFY,
                false
            );

            createIfMissing(
                context,
                nm,
                CHANNEL_ACCOUNT,
                context.getString(R.string.channel_account_name),
                context.getString(R.string.channel_account_desc),
                NotificationManager.IMPORTANCE_DEFAULT,
                true,
                false,
                accent,
                SOUND_NOTIFY,
                false
            );

            createIfMissing(
                context,
                nm,
                CHANNEL_MUSIC,
                context.getString(R.string.channel_music_name),
                context.getString(R.string.channel_music_desc),
                NotificationManager.IMPORTANCE_DEFAULT,
                true,
                false,
                accent,
                SOUND_NOTIFY,
                false
            );

            createIfMissing(
                context,
                nm,
                CHANNEL_UPDATES,
                context.getString(R.string.channel_updates_name),
                context.getString(R.string.channel_updates_desc),
                NotificationManager.IMPORTANCE_DEFAULT,
                true,
                false,
                accent,
                SOUND_NOTIFY,
                false
            );

            createIfMissing(
                context,
                nm,
                CHANNEL_MTU_SPACE,
                context.getString(R.string.channel_mtu_space_name),
                context.getString(R.string.channel_mtu_space_desc),
                NotificationManager.IMPORTANCE_DEFAULT,
                true,
                true,
                accent,
                SOUND_SOCIAL,
                false
            );

            createIfMissing(
                context,
                nm,
                CHANNEL_UPLOADS,
                context.getString(R.string.channel_uploads_name),
                context.getString(R.string.channel_uploads_desc),
                NotificationManager.IMPORTANCE_LOW,
                false,
                false,
                accent,
                null,
                false
            );

            NotificationChannel liveUpdates = nm.getNotificationChannel(CHANNEL_LIVE_UPDATES);
            if (liveUpdates == null) {
                // OneSignal & Android 16: IMPORTANCE_LOW keeps frequent updates silent while still eligible for promotion.
                liveUpdates = new NotificationChannel(
                    CHANNEL_LIVE_UPDATES,
                    context.getString(R.string.channel_live_updates_name),
                    NotificationManager.IMPORTANCE_LOW
                );
                liveUpdates.setDescription(context.getString(R.string.channel_live_updates_desc));
                liveUpdates.setShowBadge(false);
                liveUpdates.enableLights(false);
                liveUpdates.enableVibration(false);
                liveUpdates.setSound(null, null);
                nm.createNotificationChannel(liveUpdates);
            }

            NotificationChannel musicCh = nm.getNotificationChannel(CHANNEL_MUSIC_PLAYBACK);
            if (musicCh == null) {
                musicCh = new NotificationChannel(
                    CHANNEL_MUSIC_PLAYBACK,
                    "Flick Music Playback",
                    NotificationManager.IMPORTANCE_LOW
                );
                musicCh.setDescription("Lock-screen and notification controls for Flick Music playback.");
                musicCh.setShowBadge(false);
                musicCh.enableLights(false);
                musicCh.enableVibration(false);
                musicCh.setSound(null, null);
                musicCh.setLockscreenVisibility(android.app.Notification.VISIBILITY_PUBLIC);
                nm.createNotificationChannel(musicCh);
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

    private static Uri resolveRawSoundUri(Context context, String soundName) {
        if (context == null || soundName == null || soundName.isEmpty()) return null;
        try {
            String pkg = context.getPackageName();
            int resId = context.getResources().getIdentifier(soundName, "raw", pkg);
            if (resId == 0) {
                Log.w(TAG, "Raw sound resource not found: " + soundName);
                return null;
            }
            return Uri.parse(ContentResolver.SCHEME_ANDROID_RESOURCE + "://" + pkg + "/raw/" + soundName);
        } catch (Throwable t) {
            Log.w(TAG, "Failed to resolve sound URI for " + soundName + ": " + t.getMessage());
            return null;
        }
    }

    private static void createIfMissing(
        Context context,
        NotificationManager nm,
        String id,
        String name,
        String desc,
        int importance,
        boolean showBadge,
        boolean vibrate,
        int lightColor,
        String soundName,
        boolean isRingtone
    ) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        if (nm.getNotificationChannel(id) != null) return;

        NotificationChannel ch = new NotificationChannel(id, name, importance);
        ch.setDescription(desc);
        ch.setShowBadge(showBadge);
        ch.enableVibration(vibrate);
        ch.enableLights(true);
        ch.setLightColor(lightColor);

        if (soundName != null) {
            Uri soundUri = resolveRawSoundUri(context, soundName);
            if (soundUri != null) {
                AudioAttributes attrs = new AudioAttributes.Builder()
                    .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                    .setUsage(
                        isRingtone
                            ? AudioAttributes.USAGE_NOTIFICATION_RINGTONE
                            : AudioAttributes.USAGE_NOTIFICATION
                    )
                    .build();
                ch.setSound(soundUri, attrs);
            }
        } else if (importance <= NotificationManager.IMPORTANCE_LOW) {
            ch.setSound(null, null);
        }

        nm.createNotificationChannel(ch);
    }
}
