package com.faratech.flick;

import android.app.Notification;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Paint;
import android.graphics.PorterDuff;
import android.graphics.PorterDuffXfermode;
import android.graphics.Rect;
import android.graphics.drawable.Icon;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.util.Log;
import androidx.annotation.Keep;
import androidx.annotation.RequiresApi;
import androidx.core.app.NotificationCompat;
import androidx.core.app.Person;
import androidx.core.app.RemoteInput;
import androidx.core.graphics.drawable.IconCompat;
import com.onesignal.notifications.IDisplayableMutableNotification;
import com.onesignal.notifications.INotificationReceivedEvent;
import com.onesignal.notifications.INotificationServiceExtension;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import org.json.JSONObject;

/**
 * OneSignal Android SDK 5.x NotificationServiceExtension for Flick.
 *
 * Guarantees:
 * - Permanently drops all legacy typing push notifications ("was typing but didn't send", etc.).
 * - Renders rich WhatsApp/Telegram-style MessagingStyle notifications for DMs and group chats
 *   with sender name, actual message text / media labels, optional avatar, smart grouping,
 *   lock-screen privacy controls, RemoteInput Quick Reply, and Mark as Read.
 * - Uses distinct monochrome Flick vector icons (ic_notif_*) per notification category.
 * - Handles Flick Live Updates & incoming call routing without duplicating pipelines.
 * - Never logs private message bodies.
 */
@Keep
public class FlickNotificationServiceExtension implements INotificationServiceExtension {
    private static final String TAG = "FlickNotifExt";
    private static final long ACTIVITY_TIMEOUT_MS = 4L * 60L * 60L * 1000L;
    private static final int LIVE_ID_FALLBACK_BASE = 52100;
    private static final int LIVE_ID_FALLBACK_SPAN = 8000;
    private static final int DM_ID_BASE = 71000;
    private static final int DM_ID_SPAN = 8000;
    private static final int DM_SUMMARY_ID = 79999;
    private static final String GROUP_KEY_MESSAGES = "flick_messages_group";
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

        // 1. Incoming / active call signaling
        JSONObject callPayload = additionalData != null ? additionalData.optJSONObject("flick_call") : null;
        if (callPayload != null) {
            String callEvent = optNonEmpty(callPayload, "event", "").toLowerCase();
            if ("missed".equals(callEvent)) {
                applyContextualBranding(notification, "call_missed", additionalData);
                return;
            }
            event.preventDefault(true);
            try {
                if ("invite".equals(callEvent)) {
                    FlickCallManager.handleIncomingCallPush(appCtx, callPayload);
                } else if ("answered".equals(callEvent)) {
                    FlickCallManager.notifyAnsweredElsewhere(appCtx, optNonEmpty(callPayload, "call_id", ""));
                } else if ("cancel".equals(callEvent) || "end".equals(callEvent) || "ended".equals(callEvent)) {
                    FlickCallManager.dismissIncomingCall(appCtx, optNonEmpty(callPayload, "call_id", ""), true);
                }
            } catch (Throwable t) {
                Log.w(TAG, "Failed to handle flick_call event: " + t.getMessage());
            }
            return;
        }

        // 2. Live Updates
        JSONObject livePayload = additionalData != null ? additionalData.optJSONObject("live_notification") : null;
        if (livePayload != null) {
            event.preventDefault(true);
            try {
                NotificationManager nm = (NotificationManager) appCtx.getSystemService(Context.NOTIFICATION_SERVICE);
                if (nm == null) return;
                FlickNotificationChannels.ensureAll(appCtx);
                handleLiveUpdate(livePayload, notification, nm, appCtx);
            } catch (Throwable t) {
                Log.w(TAG, "Failed to handle Live Update: " + t.getMessage());
            }
            return;
        }

        // 3. Permanently block ALL legacy typing notifications ("was typing but didn't send")
        String notifKind = optNonEmpty(additionalData, "kind", optNonEmpty(additionalData, "type", "")).toLowerCase();
        String rawTitleLower = (notification.getTitle() != null ? notification.getTitle() : "").toLowerCase();
        String rawBodyLower = (notification.getBody() != null ? notification.getBody() : "").toLowerCase();
        if (
            isTypingKind(notifKind) ||
            rawTitleLower.contains("was typing") ||
            rawBodyLower.contains("was typing") ||
            rawBodyLower.contains("started typing") ||
            rawBodyLower.contains("didn't send a message") ||
            rawBodyLower.contains("didnt send a message")
        ) {
            event.preventDefault(true);
            return;
        }

        // 4. Rich MessagingStyle notifications for DMs & group messages with Quick Reply + Mark as Read
        if (isRealMessageKind(notifKind)) {
            event.preventDefault(true);
            try {
                FlickNotificationChannels.ensureAll(appCtx);
                postRichMessageNotification(appCtx, notification, notifKind, additionalData);
            } catch (Throwable t) {
                Log.w(TAG, "Rich message notification failed, falling back: " + t.getMessage());
                applyContextualBranding(notification, notifKind, additionalData);
            }
            return;
        }

        // 5. All other Flick pushes: enforce distinct monochrome Flick vector icon & accent color
        applyContextualBranding(notification, notifKind, additionalData);
    }

    private static void postRichMessageNotification(
        Context appCtx,
        IDisplayableMutableNotification notification,
        String kind,
        JSONObject data
    ) {
        NotificationManager nm = (NotificationManager) appCtx.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null) return;

        final boolean isGroup = "group_message".equals(kind) || !optNonEmpty(data, "group_id", "").isEmpty();
        final String groupId = optNonEmpty(data, "group_id", "");
        final String groupName = optNonEmpty(data, "group_name", "Group chat");
        final String senderId = optNonEmpty(data, "senderId", optNonEmpty(data, "actorId", ""));
        final String senderHandle = optNonEmpty(data, "sender_handle", "").replaceFirst("^@+", "");
        final String senderNameRaw = optNonEmpty(
            data,
            "sender_name",
            !senderHandle.isEmpty() ? senderHandle : "Someone on Flick"
        );
        final String convKey = optNonEmpty(data, "conversation_id", isGroup ? ("grp:" + groupId) : ("dm:" + senderId));
        final int notifId = resolveDmNotificationId(convKey);

        final boolean hideContent = data != null && data.optBoolean("hide_content", false);
        final boolean hideSender = data != null && data.optBoolean("hide_sender", false);
        final boolean hideAvatar = data != null && data.optBoolean("hide_avatar", false);
        final boolean lockPrivate = hideContent || (data != null && data.optBoolean("lock_screen_private", false));
        final boolean allowQuickReply = data == null || data.optBoolean("quick_reply_enabled", true);

        final String displaySender = hideSender ? "Flick" : senderNameRaw;
        final String mediaLabel = resolveMediaLabel(data);

        String rawBody = notification.getBody() != null ? notification.getBody().trim() : "";
        final String displayBody;
        if (hideContent) {
            displayBody = hideSender ? "New message" : "New message";
        } else if (!mediaLabel.isEmpty() && rawBody.isEmpty()) {
            displayBody = mediaLabel;
        } else if (!mediaLabel.isEmpty() && !rawBody.isEmpty() && !rawBody.toLowerCase().contains("sent you")) {
            displayBody = mediaLabel + " — " + rawBody;
        } else if (!rawBody.isEmpty()) {
            displayBody = rawBody;
        } else {
            displayBody = "Sent a message";
        }

        final String route = optNonEmpty(
            data,
            "deepLink",
            optNonEmpty(data, "route", isGroup && !groupId.isEmpty() ? "/groups/" + groupId : (!senderId.isEmpty() ? "/messages/" + senderId : "/messages"))
        );

        final String avatarUrl = (!hideAvatar && !hideSender) ? optNonEmpty(data, "avatar_url", optNonEmpty(data, "sender_avatar", "")) : "";
        Bitmap avatarBmp = !avatarUrl.isEmpty() ? fetchCircleAvatar(avatarUrl) : null;

        Person.Builder personBuilder = new Person.Builder().setName(displaySender);
        if (!senderId.isEmpty()) personBuilder.setKey(senderId);
        if (avatarBmp != null) personBuilder.setIcon(IconCompat.createWithBitmap(avatarBmp));
        Person senderPerson = personBuilder.build();

        Person selfPerson = new Person.Builder().setName("You").setKey("self").build();
        NotificationCompat.MessagingStyle style = new NotificationCompat.MessagingStyle(selfPerson);
        if (isGroup && !hideSender) {
            style.setGroupConversation(true);
            style.setConversationTitle(groupName);
        }
        style.addMessage(displayBody, System.currentTimeMillis(), senderPerson);

        PendingIntent tapIntent = buildTapPendingIntent(appCtx, notifId, route);

        NotificationCompat.Builder builder = new NotificationCompat.Builder(appCtx, FlickNotificationChannels.CHANNEL_MESSAGES)
            .setSmallIcon(isGroup ? R.drawable.ic_notif_group : R.drawable.ic_notif_message)
            .setColor(COLOR_ACCENT)
            .setContentTitle(hideSender ? "Flick" : (isGroup ? groupName : displaySender))
            .setContentText(displayBody)
            .setStyle(style)
            .setContentIntent(tapIntent)
            .setAutoCancel(true)
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setCategory(NotificationCompat.CATEGORY_MESSAGE)
            .setVisibility(lockPrivate ? NotificationCompat.VISIBILITY_PRIVATE : NotificationCompat.VISIBILITY_PUBLIC)
            .setGroup(GROUP_KEY_MESSAGES)
            .setGroupAlertBehavior(NotificationCompat.GROUP_ALERT_CHILDREN);

        if (avatarBmp != null) {
            builder.setLargeIcon(avatarBmp);
        }

        if (lockPrivate) {
            Notification publicVersion = new NotificationCompat.Builder(appCtx, FlickNotificationChannels.CHANNEL_MESSAGES)
                .setSmallIcon(isGroup ? R.drawable.ic_notif_group : R.drawable.ic_notif_message)
                .setColor(COLOR_ACCENT)
                .setContentTitle("Flick")
                .setContentText("New message")
                .build();
            builder.setPublicVersion(publicVersion);
        }

        if (allowQuickReply && !hideContent && (isGroup ? !groupId.isEmpty() : !senderId.isEmpty())) {
            Intent replyIntent = new Intent(appCtx, FlickMessageActionReceiver.class);
            replyIntent.setAction(FlickMessageActionReceiver.ACTION_QUICK_REPLY);
            replyIntent.putExtra("notif_id", notifId);
            replyIntent.putExtra("conversation_id", convKey);
            replyIntent.putExtra("group_id", groupId);
            replyIntent.putExtra("sender_id", senderId);
            replyIntent.putExtra("is_group", isGroup);

            int replyFlags = PendingIntent.FLAG_UPDATE_CURRENT;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                replyFlags |= PendingIntent.FLAG_MUTABLE;
            }
            PendingIntent replyPending = PendingIntent.getBroadcast(appCtx, notifId + 1, replyIntent, replyFlags);
            RemoteInput remoteInput = new RemoteInput.Builder(FlickMessageActionReceiver.KEY_TEXT_REPLY)
                .setLabel("Reply")
                .build();
            NotificationCompat.Action replyAction = new NotificationCompat.Action.Builder(
                R.drawable.ic_notif_message,
                "Reply",
                replyPending
            )
                .addRemoteInput(remoteInput)
                .setAllowGeneratedReplies(true)
                .build();
            builder.addAction(replyAction);
        }

        Intent readIntent = new Intent(appCtx, FlickMessageActionReceiver.class);
        readIntent.setAction(FlickMessageActionReceiver.ACTION_MARK_READ);
        readIntent.putExtra("notif_id", notifId);
        readIntent.putExtra("conversation_id", convKey);
        readIntent.putExtra("group_id", groupId);
        readIntent.putExtra("sender_id", senderId);
        readIntent.putExtra("is_group", isGroup);
        int readFlags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            readFlags |= PendingIntent.FLAG_IMMUTABLE;
        }
        PendingIntent readPending = PendingIntent.getBroadcast(appCtx, notifId + 2, readIntent, readFlags);
        builder.addAction(0, "Mark as read", readPending);

        nm.notify(notifId, builder.build());

        // Group summary notification so multiple conversations stack cleanly
        PendingIntent inboxIntent = buildTapPendingIntent(appCtx, DM_SUMMARY_ID, "/messages");
        Notification summary = new NotificationCompat.Builder(appCtx, FlickNotificationChannels.CHANNEL_MESSAGES)
            .setSmallIcon(R.drawable.ic_notif_message)
            .setColor(COLOR_ACCENT)
            .setContentTitle("Flick")
            .setContentText("New messages")
            .setContentIntent(inboxIntent)
            .setGroup(GROUP_KEY_MESSAGES)
            .setGroupSummary(true)
            .setAutoCancel(true)
            .setGroupAlertBehavior(NotificationCompat.GROUP_ALERT_CHILDREN)
            .build();
        nm.notify(DM_SUMMARY_ID, summary);
    }

    private static String resolveMediaLabel(JSONObject data) {
        if (data == null) return "";
        String explicit = optNonEmpty(data, "media_label", "");
        if (!explicit.isEmpty()) return explicit;
        String mediaType = optNonEmpty(data, "media_type", "").toLowerCase();
        boolean isCameraFlick = data.optBoolean("is_camera_flick", false);
        if (isCameraFlick || "flick".equals(mediaType)) return "Flick";
        if ("image".equals(mediaType) || "photo".equals(mediaType)) return "Photo";
        if ("video".equals(mediaType)) return "Video";
        if ("audio".equals(mediaType) || "voice".equals(mediaType)) {
            int sec = data.optInt("duration_sec", 0);
            if (sec > 0) {
                int m = sec / 60;
                int s = sec % 60;
                return String.format("Voice message (%d:%02d)", m, s);
            }
            return "Voice message";
        }
        if ("file".equals(mediaType) || "document".equals(mediaType)) {
            String fname = optNonEmpty(data, "file_name", "");
            return fname.isEmpty() ? "File" : "File (" + fname + ")";
        }
        if ("sticker".equals(mediaType)) return "Sticker";
        return "";
    }

    private static int resolveSmallIconForKind(String kind) {
        if (kind == null) return R.drawable.ic_stat_onesignal_default;
        switch (kind) {
            case "message":
            case "dm":
            case "direct_message":
            case "message_reply":
            case "message_reaction":
                return R.drawable.ic_notif_message;
            case "group_message":
                return R.drawable.ic_notif_group;
            case "call":
            case "call_invite":
                return R.drawable.ic_notif_call_incoming;
            case "call_missed":
            case "missed_call":
                return R.drawable.ic_notif_call_missed;
            case "like":
            case "reaction":
            case "post_like":
            case "comment_like":
            case "story_like":
            case "repost":
                return R.drawable.ic_notif_like;
            case "comment":
            case "reply":
            case "comment_reply":
                return R.drawable.ic_notif_comment;
            case "follow":
            case "friend_request":
            case "friend_accept":
                return R.drawable.ic_notif_follow;
            case "story":
            case "story_view":
            case "story_reply":
            case "story_mention":
                return R.drawable.ic_notif_story;
            case "mention":
            case "tag":
                return R.drawable.ic_notif_mention;
            case "news":
            case "creator_update":
            case "discover_update":
                return R.drawable.ic_notif_news;
            case "music":
            case "music_release":
            case "music_share":
            case "artist_update":
                return R.drawable.ic_notif_music;
            case "product_update":
            case "whats_new":
            case "engagement":
            case "reminder":
                return R.drawable.ic_notif_update;
            case "mtu_space":
            case "alumni":
            case "alumni_event":
            case "alumni_opportunity":
            case "alumni_post":
                return R.drawable.ic_notif_mtu;
            default:
                return R.drawable.ic_stat_onesignal_default;
        }
    }

    private static void applyContextualBranding(
        IDisplayableMutableNotification notification,
        String kind,
        JSONObject additionalData
    ) {
        final int iconRes = resolveSmallIconForKind(kind);
        try {
            notification.setExtender(builder -> {
                builder.setSmallIcon(iconRes);
                builder.setColor(COLOR_ACCENT);
                return builder;
            });
        } catch (Throwable t) {
            Log.w(TAG, "Failed to apply Flick icon branding: " + t.getMessage());
        }
    }

    private static Bitmap fetchCircleAvatar(String rawUrl) {
        if (rawUrl == null || !rawUrl.startsWith("https://")) return null;
        HttpURLConnection conn = null;
        InputStream in = null;
        try {
            URL url = new URL(rawUrl);
            conn = (HttpURLConnection) url.openConnection();
            conn.setConnectTimeout(2500);
            conn.setReadTimeout(3000);
            conn.setDoInput(true);
            conn.connect();
            if (conn.getResponseCode() != 200) return null;
            in = conn.getInputStream();
            Bitmap src = BitmapFactory.decodeStream(in);
            if (src == null) return null;
            int size = Math.min(192, Math.min(src.getWidth(), src.getHeight()));
            Bitmap scaled = Bitmap.createScaledBitmap(src, size, size, true);
            Bitmap output = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888);
            Canvas canvas = new Canvas(output);
            Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);
            Rect rect = new Rect(0, 0, size, size);
            canvas.drawARGB(0, 0, 0, 0);
            canvas.drawCircle(size / 2f, size / 2f, size / 2f, paint);
            paint.setXfermode(new PorterDuffXfermode(PorterDuff.Mode.SRC_IN));
            canvas.drawBitmap(scaled, rect, rect, paint);
            return output;
        } catch (Throwable ignored) {
            return null;
        } finally {
            try {
                if (in != null) in.close();
            } catch (Throwable ignored) {}
            if (conn != null) conn.disconnect();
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
            "message_reply".equals(kind);
    }

    private static int resolveDmNotificationId(String key) {
        String k = key != null && !key.isEmpty() ? key : "dm";
        int hash = ("dm:" + k).hashCode();
        if (hash == Integer.MIN_VALUE) hash = 0;
        return DM_ID_BASE + (Math.abs(hash) % DM_ID_SPAN);
    }

    private static void handleLiveUpdate(
        JSONObject payload,
        IDisplayableMutableNotification rawNotif,
        NotificationManager nm,
        Context appCtx
    ) {
        String key = optNonEmpty(payload, "key", "");
        if (key.isEmpty()) return;

        int notificationId = resolveNotificationId(key);
        String eventType = optNonEmpty(payload, "event", "").toLowerCase();
        JSONObject attributes = payload.optJSONObject("event_attributes");
        if (attributes == null) attributes = new JSONObject();
        JSONObject updates = payload.optJSONObject("event_updates");
        if (updates == null) updates = new JSONObject();

        switch (eventType) {
            case "start":
                LiveUpdateState.clearDismissed(appCtx, key);
                postLiveNotification(key, attributes, updates, rawNotif, notificationId, appCtx, nm);
                break;
            case "update":
                if (LiveUpdateState.isDismissed(appCtx, key)) return;
                postLiveNotification(key, attributes, updates, rawNotif, notificationId, appCtx, nm);
                break;
            case "end":
                nm.cancel(notificationId);
                LiveUpdateState.clearDismissed(appCtx, key);
                break;
            default:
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
        Notification.Builder builder = new Notification.Builder(context, FlickNotificationChannels.CHANNEL_LIVE_UPDATES)
            .setContentTitle(title)
            .setContentText(body)
            .setSmallIcon(R.drawable.ic_notif_update)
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
            String chip = shortCriticalText.length() > 14 ? shortCriticalText.substring(0, 14) : shortCriticalText;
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

        Bundle extras = new Bundle();
        extras.putBoolean("android.requestPromotedOngoing", true);
        builder.addExtras(extras);
        return builder.build();
    }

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
            .setSmallIcon(R.drawable.ic_notif_update)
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
