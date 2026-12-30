package com.faratech.flick;

import android.app.Notification;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.graphics.Color;
import android.graphics.drawable.Icon;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.util.Log;
import androidx.annotation.Keep;
import androidx.annotation.RequiresApi;
import androidx.core.app.NotificationCompat;
import com.onesignal.notifications.IDisplayableMutableNotification;
import com.onesignal.notifications.INotificationReceivedEvent;
import com.onesignal.notifications.INotificationServiceExtension;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import org.json.JSONObject;

/**
 * OneSignal Android SDK 5.x NotificationServiceExtension implementing Android Live Updates
 * per https://documentation.onesignal.com/docs/en/android-live-notifications
 *
 * Key guarantees:
 * - Calls event.preventDefault(true) to discard immediately (no 30s worker stall).
 * - Parses the official `data.live_notification` schema (`key`, `event`, `event_attributes`,
 *   `event_updates`) with start / update / end lifecycle support.
 * - Uses stable per-key Android notification IDs so `notify(...)` updates in place.
 * - Tracks user dismissals/Unpin via LiveUpdateState + LiveUpdateDismissReceiver so
 *   superseded `update` pushes never resurrect a rejected notification.
 * - Uses the API 36-compatible `"android.requestPromotedOngoing"` Bundle extra (since
 *   setRequestPromotedOngoing was added in API 36.1) + Notification.ProgressStyle +
 *   setShortCriticalText on API 36+, with clean NotificationCompat fallback on API < 36.
 * - Leaves all standard Flick pushes (DMs, likes, comments, replies, follows, stories,
 *   calls, news) completely untouched so OneSignal renders them with Flick's custom sounds.
 */
@Keep
public class FlickNotificationServiceExtension implements INotificationServiceExtension {
    private static final String TAG = "FlickLiveNotif";
    private static final long ACTIVITY_TIMEOUT_MS = 4L * 60L * 60L * 1000L; // 4h safety backstop
    private static final int LIVE_ID_FALLBACK_BASE = 52100;
    private static final int LIVE_ID_FALLBACK_SPAN = 8000;
    private static final int TYPING_ID_BASE = 61000;
    private static final int TYPING_ID_SPAN = 5000;
    private static final long TYPING_START_TIMEOUT_MS = 25_000L;
    private static final long TYPING_STOP_TIMEOUT_MS = 120_000L;
    private static final int COLOR_ACCENT = Color.parseColor("#C5E863");
    private static final int COLOR_TRACK = Color.parseColor("#3A3A3A");

    private static final Map<String, Integer> KEY_MAP;
    static {
        Map<String, Integer> m = new HashMap<>();
        m.put("progress", 52001);
        m.put("upload", 52002);
        m.put("broadcast", 52003);
        m.put("delivery", 52004);
        m.put("match", 52005);
        KEY_MAP = Collections.unmodifiableMap(m);
    }

    @Override
    public void onNotificationReceived(INotificationReceivedEvent event) {
        if (event == null) return;
        Context appCtx = event.getContext() != null ? event.getContext().getApplicationContext() : null;
        IDisplayableMutableNotification notification = event.getNotification();
        if (appCtx == null || notification == null) return;

        JSONObject additionalData = notification.getAdditionalData();
        JSONObject callPayload = additionalData != null
            ? additionalData.optJSONObject("flick_call")
            : null;

        if (callPayload != null) {
            String callEvent = optNonEmpty(callPayload, "event", "").toLowerCase();
            if ("missed".equals(callEvent)) {
                // Let OneSignal render missed-call notification normally.
                return;
            }
            event.preventDefault(true);
            try {
                if ("invite".equals(callEvent)) {
                    FlickCallManager.handleIncomingCallPush(appCtx, callPayload);
                } else if ("answered".equals(callEvent)) {
                    String callId = optNonEmpty(callPayload, "call_id", "");
                    FlickCallManager.notifyAnsweredElsewhere(appCtx, callId);
                } else if ("cancel".equals(callEvent) || "end".equals(callEvent) || "ended".equals(callEvent)) {
                    String callId = optNonEmpty(callPayload, "call_id", "");
                    FlickCallManager.dismissIncomingCall(appCtx, callId, true);
                }
            } catch (Throwable t) {
                Log.w(TAG, "Failed to handle flick_call event: " + t.getMessage());
            }
            return;
        }

        JSONObject livePayload = additionalData != null
            ? additionalData.optJSONObject("live_notification")
            : null;

        if (livePayload == null) {
            String notifKind = optNonEmpty(additionalData, "kind", optNonEmpty(additionalData, "type", "")).toLowerCase();
            if (isTypingKind(notifKind)) {
                handleTypingNotification(event, notifKind, notification, additionalData, appCtx);
                return;
            }
            // Cancel any lingering typing notification for this conversation as soon as a real message arrives.
            if (isRealMessageKind(notifKind)) {
                cancelTypingForConversation(appCtx, additionalData);
            }
            // Standard Flick push — enforce monochrome Flick small icon & accent color on-device,
            // and enrich private DM notifications locally from non-PII metadata (sender_handle / media_type).
            applyStandardFlickBrandingAndDmMetadata(notification, additionalData);
            return;
        }

        // Discard OneSignal's default display immediately (requires SDK 5.1.14+; app uses 5.11.2).
        event.preventDefault(true);

        try {
            NotificationManager nm = (NotificationManager) appCtx.getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm == null) {
                Log.w(TAG, "NotificationManager not available.");
                return;
            }

            FlickNotificationChannels.ensureAll(appCtx);
            handleLiveUpdate(livePayload, notification, nm, appCtx);
        } catch (Throwable t) {
            Log.w(TAG, "Failed to handle Live Update: " + t.getMessage());
        }
    }

    private static void applyStandardFlickBrandingAndDmMetadata(
        IDisplayableMutableNotification notification,
        JSONObject additionalData
    ) {
        final String kind = optNonEmpty(additionalData, "kind", optNonEmpty(additionalData, "type", "")).toLowerCase();
        final boolean isDm =
            "message".equals(kind) ||
            "dm".equals(kind) ||
            "direct_message".equals(kind) ||
            "group_message".equals(kind) ||
            "message_reply".equals(kind) ||
            "story_reply".equals(kind);

        final String senderHandle = optNonEmpty(additionalData, "sender_handle", "").replaceFirst("^@+", "");
        final String senderId = optNonEmpty(additionalData, "senderId", optNonEmpty(additionalData, "actorId", ""));
        final String mediaType = optNonEmpty(additionalData, "media_type", "").toLowerCase();
        final boolean isCameraFlick = additionalData != null && additionalData.optBoolean("is_camera_flick", false);

        String dmTitleLocal = null;
        String dmBodyLocal = null;
        if (isDm) {
            if (!senderHandle.isEmpty()) {
                dmTitleLocal = "New message from @" + senderHandle;
            } else if (!senderId.isEmpty()) {
                String shortId = senderId.length() > 8 ? senderId.substring(0, 8) : senderId;
                dmTitleLocal = "New message (" + shortId + ")";
            } else {
                dmTitleLocal = "New message on Flick";
            }

            if ("story_reply".equals(kind)) {
                dmBodyLocal = "Replied to your story on Flick";
            } else if (isCameraFlick || "flick".equals(mediaType)) {
                dmBodyLocal = "Sent you a Flick";
            } else if ("image".equals(mediaType)) {
                dmBodyLocal = "Sent you a photo";
            } else if ("video".equals(mediaType)) {
                dmBodyLocal = "Sent you a video";
            } else if ("audio".equals(mediaType)) {
                dmBodyLocal = "Sent you a voice note";
            } else if ("file".equals(mediaType)) {
                dmBodyLocal = "Sent you a file";
            } else {
                dmBodyLocal = "Tap to read your message";
            }
        }

        final String finalTitle = dmTitleLocal;
        final String finalBody = dmBodyLocal;

        try {
            notification.setExtender(builder -> {
                builder.setSmallIcon(R.drawable.ic_stat_onesignal_default);
                builder.setColor(COLOR_ACCENT);
                if (finalTitle != null) {
                    builder.setContentTitle(finalTitle);
                }
                if (finalBody != null) {
                    builder.setContentText(finalBody);
                }
                return builder;
            });
        } catch (Throwable t) {
            Log.w(TAG, "Failed to apply Flick notification extender: " + t.getMessage());
        }
    }

    private static boolean isTypingKind(String kind) {
        return "typing".equals(kind) ||
            "typing_start".equals(kind) ||
            "typing_stop".equals(kind) ||
            "typing_sent".equals(kind);
    }

    private static boolean isRealMessageKind(String kind) {
        return "message".equals(kind) ||
            "dm".equals(kind) ||
            "direct_message".equals(kind) ||
            "group_message".equals(kind) ||
            "message_reply".equals(kind) ||
            "story_reply".equals(kind);
    }

    private static int resolveTypingNotificationId(String convKey) {
        String k = convKey != null && !convKey.isEmpty() ? convKey : "default";
        int hash = ("typing:" + k).hashCode();
        if (hash == Integer.MIN_VALUE) hash = 0;
        return TYPING_ID_BASE + (Math.abs(hash) % TYPING_ID_SPAN);
    }

    private static void cancelTypingForConversation(Context appCtx, JSONObject additionalData) {
        try {
            NotificationManager nm = (NotificationManager) appCtx.getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm == null) return;
            String convKey = optNonEmpty(
                additionalData,
                "conversation_id",
                optNonEmpty(additionalData, "group_id", optNonEmpty(additionalData, "senderId", ""))
            );
            if (!convKey.isEmpty()) {
                nm.cancel(resolveTypingNotificationId(convKey));
            }
        } catch (Throwable ignored) {}
    }

    private static void handleTypingNotification(
        INotificationReceivedEvent event,
        String kind,
        IDisplayableMutableNotification notification,
        JSONObject additionalData,
        Context appCtx
    ) {
        if ("typing_sent".equals(kind)) {
            // Message sent replaces the typing card immediately with a normal message alert.
            cancelTypingForConversation(appCtx, additionalData);
            applyStandardFlickBrandingAndDmMetadata(notification, additionalData);
            return;
        }

        event.preventDefault(true);
        try {
            NotificationManager nm = (NotificationManager) appCtx.getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm == null) return;
            FlickNotificationChannels.ensureAll(appCtx);

            String convKey = optNonEmpty(
                additionalData,
                "conversation_id",
                optNonEmpty(additionalData, "group_id", optNonEmpty(additionalData, "senderId", "chat"))
            );
            int notifId = resolveTypingNotificationId(convKey);
            String title = notification.getTitle() != null && !notification.getTitle().trim().isEmpty()
                ? notification.getTitle().trim()
                : ("typing_stop".equals(kind) ? "Stopped typing" : "Someone is typing…");
            String body = notification.getBody() != null && !notification.getBody().trim().isEmpty()
                ? notification.getBody().trim()
                : "Tap to open chat";
            String route = optNonEmpty(additionalData, "deepLink", optNonEmpty(additionalData, "route", "/messages"));
            PendingIntent tapIntent = buildTapPendingIntent(appCtx, notifId, route);
            long timeoutMs = "typing_stop".equals(kind) ? TYPING_STOP_TIMEOUT_MS : TYPING_START_TIMEOUT_MS;

            Notification built = new NotificationCompat.Builder(appCtx, FlickNotificationChannels.CHANNEL_TYPING)
                .setSmallIcon(R.drawable.ic_stat_onesignal_default)
                .setColor(COLOR_ACCENT)
                .setContentTitle(title)
                .setContentText(body)
                .setContentIntent(tapIntent)
                .setAutoCancel(true)
                .setOnlyAlertOnce(true)
                .setSilent(true)
                .setPriority(NotificationCompat.PRIORITY_LOW)
                .setCategory(NotificationCompat.CATEGORY_MESSAGE)
                .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
                .setTimeoutAfter(timeoutMs)
                .build();

            nm.notify(notifId, built);
        } catch (Throwable t) {
            Log.w(TAG, "Failed to update typing notification: " + t.getMessage());
        }
    }

    private static void handleLiveUpdate(
        JSONObject payload,
        IDisplayableMutableNotification rawNotif,
        NotificationManager nm,
        Context appCtx
    ) {
        String key = optNonEmpty(payload, "key", "");
        if (key.isEmpty()) {
            Log.w(TAG, "Live Update missing 'key'.");
            return;
        }

        int notificationId = resolveNotificationId(key);
        String eventType = optNonEmpty(payload, "event", "").toLowerCase();
        JSONObject attributes = payload.optJSONObject("event_attributes");
        if (attributes == null) attributes = new JSONObject();
        JSONObject updates = payload.optJSONObject("event_updates");
        if (updates == null) updates = new JSONObject();

        switch (eventType) {
            case "start":
                // A fresh activity clears any prior dismissal recorded for this key.
                LiveUpdateState.clearDismissed(appCtx, key);
                postLiveNotification(key, attributes, updates, rawNotif, notificationId, appCtx, nm);
                break;

            case "update":
                // Never resurrect a Live Update the user swiped away or unpinned.
                if (LiveUpdateState.isDismissed(appCtx, key)) {
                    Log.i(TAG, "Skipping update for dismissed Live Update key=" + key);
                    return;
                }
                postLiveNotification(key, attributes, updates, rawNotif, notificationId, appCtx, nm);
                break;

            case "end":
                nm.cancel(notificationId);
                LiveUpdateState.clearDismissed(appCtx, key);
                Log.i(TAG, "Ended & canceled Live Update key=" + key + " id=" + notificationId);
                break;

            default:
                Log.w(TAG, "Unknown Live Update event=" + eventType + " for key=" + key);
                break;
        }
    }

    private static void postLiveNotification(
        String key,
        JSONObject attributes,
        JSONObject updates,
        IDisplayableMutableNotification rawNotif,
        int notificationId,
        Context appCtx,
        NotificationManager nm
    ) {
        // The extension keeps no state between pushes; read attributes & updates on every event.
        String fallbackTitle = rawNotif.getTitle() != null && !rawNotif.getTitle().trim().isEmpty()
            ? rawNotif.getTitle().trim()
            : "Flick Live Update";
        String title = optNonEmpty(attributes, "title", fallbackTitle);

        boolean hasProgress =
            (updates.has("current_progress") && !updates.isNull("current_progress")) ||
            (updates.has("progress") && !updates.isNull("progress"));
        int maxProgress = updates.has("max_progress") && !updates.isNull("max_progress")
            ? Math.max(1, updates.optInt("max_progress", 100))
            : 100;
        int currentProgress = updates.has("current_progress") && !updates.isNull("current_progress")
            ? updates.optInt("current_progress", 0)
            : updates.optInt("progress", 0);
        currentProgress = Math.max(0, Math.min(maxProgress, currentProgress));

        String defaultBody = hasProgress
            ? currentProgress + "% complete"
            : (rawNotif.getBody() != null && !rawNotif.getBody().trim().isEmpty()
                ? rawNotif.getBody().trim()
                : "Updating…");
        String body = optNonEmpty(updates, "body", optNonEmpty(attributes, "body", defaultBody));

        String defaultChip = hasProgress ? (currentProgress + "%") : "";
        String shortCriticalText = optNonEmpty(
            updates,
            "short_critical_text",
            optNonEmpty(attributes, "short_critical_text", defaultChip)
        );

        String route = optNonEmpty(attributes, "route", optNonEmpty(rawNotif.getAdditionalData(), "deepLink", "/"));
        PendingIntent tapIntent = buildTapPendingIntent(appCtx, notificationId, route);
        PendingIntent dismissIntent = LiveUpdateState.dismissIntent(appCtx, key, notificationId);

        Notification built;
        if (Build.VERSION.SDK_INT >= 36) {
            built = buildPromotedLiveUpdate(
                appCtx,
                title,
                body,
                shortCriticalText,
                hasProgress,
                currentProgress,
                maxProgress,
                tapIntent,
                dismissIntent
            );
            try {
                boolean promotable = built.hasPromotableCharacteristics();
                boolean canPromote = nm.canPostPromotedNotifications();
                Log.i(
                    TAG,
                    "Live Update key=" + key +
                        " id=" + notificationId +
                        " hasPromotableCharacteristics=" + promotable +
                        " canPostPromotedNotifications=" + canPromote
                );
            } catch (Throwable ignored) {}
        } else {
            built = buildOngoingFallback(
                appCtx,
                title,
                body,
                shortCriticalText,
                hasProgress,
                currentProgress,
                maxProgress,
                tapIntent,
                dismissIntent
            );
        }

        nm.notify(notificationId, built);
    }

    // API 36+: promoted ongoing notification (surfaces as Live Update chip/lock screen card on API 36.1+)
    @RequiresApi(36)
    private static Notification buildPromotedLiveUpdate(
        Context context,
        String title,
        String body,
        String shortCriticalText,
        boolean hasProgress,
        int currentProgress,
        int maxProgress,
        PendingIntent tapIntent,
        PendingIntent dismissIntent
    ) {
        Notification.Builder builder = new Notification.Builder(
            context,
            FlickNotificationChannels.CHANNEL_LIVE_UPDATES
        )
            .setContentTitle(title)
            .setContentText(body)
            .setSmallIcon(R.drawable.ic_stat_onesignal_default)
            .setColor(COLOR_ACCENT)
            .setLargeIcon(Icon.createWithResource(context, R.mipmap.ic_launcher))
            .setContentIntent(tapIntent)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setAutoCancel(false)
            .setDeleteIntent(dismissIntent)
            .addAction(new Notification.Action.Builder(null, "Unpin", dismissIntent).build())
            .setTimeoutAfter(ACTIVITY_TIMEOUT_MS)
            .setVisibility(Notification.VISIBILITY_PUBLIC)
            .setCategory(hasProgress ? Notification.CATEGORY_PROGRESS : Notification.CATEGORY_STATUS);

        if (shortCriticalText != null && !shortCriticalText.isEmpty()) {
            // Android recommends <= 7 characters for the status-bar chip (e.g. "72%", "LIVE", "12 min").
            String chip = shortCriticalText.length() > 14
                ? shortCriticalText.substring(0, 14)
                : shortCriticalText;
            builder.setShortCriticalText(chip);
        }

        if (hasProgress) {
            int remaining = Math.max(0, maxProgress - currentProgress);
            List<Notification.ProgressStyle.Segment> segments = new ArrayList<>();
            if (currentProgress > 0) {
                segments.add(new Notification.ProgressStyle.Segment(currentProgress).setColor(COLOR_ACCENT));
            }
            if (remaining > 0) {
                segments.add(new Notification.ProgressStyle.Segment(remaining).setColor(COLOR_TRACK));
            }
            if (segments.isEmpty()) {
                segments.add(new Notification.ProgressStyle.Segment(maxProgress).setColor(COLOR_ACCENT));
            }
            builder.setStyle(
                new Notification.ProgressStyle()
                    .setStyledByProgress(false)
                    .setProgress(currentProgress)
                    .setProgressSegments(segments)
            );
        }

        // At compileSdk 36, setRequestPromotedOngoing / EXTRA_REQUEST_PROMOTED_ONGOING (API 36.1)
        // are not yet on the framework stub — request promotion via the documented extra string key.
        Bundle extras = new Bundle();
        extras.putBoolean("android.requestPromotedOngoing", true);
        builder.addExtras(extras);

        return builder.build();
    }

    // Below API 36: ongoing NotificationCompat card updated in-place without system promotion
    private static Notification buildOngoingFallback(
        Context context,
        String title,
        String body,
        String shortCriticalText,
        boolean hasProgress,
        int currentProgress,
        int maxProgress,
        PendingIntent tapIntent,
        PendingIntent dismissIntent
    ) {
        NotificationCompat.Builder builder = new NotificationCompat.Builder(
            context,
            FlickNotificationChannels.CHANNEL_LIVE_UPDATES
        )
            .setContentTitle(title)
            .setContentText(body)
            .setSmallIcon(R.drawable.ic_stat_onesignal_default)
            .setColor(COLOR_ACCENT)
            .setContentIntent(tapIntent)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setAutoCancel(false)
            .setDeleteIntent(dismissIntent)
            .addAction(0, "Unpin", dismissIntent)
            .setTimeoutAfter(ACTIVITY_TIMEOUT_MS)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .setCategory(hasProgress ? NotificationCompat.CATEGORY_PROGRESS : NotificationCompat.CATEGORY_STATUS);

        if (shortCriticalText != null && !shortCriticalText.isEmpty()) {
            builder.setSubText(shortCriticalText);
        }
        if (hasProgress) {
            builder.setProgress(maxProgress, currentProgress, false);
        }
        return builder.build();
    }

    private static int resolveNotificationId(String key) {
        Integer mapped = KEY_MAP.get(key);
        if (mapped != null) return mapped;
        int hash = key.hashCode();
        if (hash == Integer.MIN_VALUE) hash = 0;
        return LIVE_ID_FALLBACK_BASE + (Math.abs(hash) % LIVE_ID_FALLBACK_SPAN);
    }

    private static String optNonEmpty(JSONObject obj, String key, String fallback) {
        if (obj == null || !obj.has(key) || obj.isNull(key)) return fallback;
        String val = obj.optString(key, "").trim();
        return val.isEmpty() ? fallback : val;
    }

    private static PendingIntent buildTapPendingIntent(Context ctx, int notifId, String route) {
        Intent intent = new Intent(ctx, MainActivity.class);
        intent.setAction(Intent.ACTION_VIEW);
        String cleanRoute = route != null && !route.isEmpty() ? route.replaceFirst("^/+", "") : "";
        intent.setData(Uri.parse("flick://" + cleanRoute));
        intent.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        int flags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            flags |= PendingIntent.FLAG_IMMUTABLE;
        }
        return PendingIntent.getActivity(ctx, notifId, intent, flags);
    }
}
