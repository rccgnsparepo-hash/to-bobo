package com.faratech.flick;

import android.app.NotificationManager;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Bundle;
import android.util.Log;
import androidx.core.app.NotificationCompat;
import androidx.core.app.RemoteInput;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.json.JSONObject;

/**
 * Handles interactive notification actions (Quick Reply via RemoteInput and Mark as Read)
 * for direct messages and group messages without opening the full app.
 *
 * Security notes:
 * - Reads the Supabase project URL, anon key, user access token, and user ID strictly from
 *   private SharedPreferences ("flick_auth_bridge") populated by the signed-in web layer and
 *   wiped on logout. No credentials or service-role keys are hardcoded here.
 * - Never logs message contents.
 */
public class FlickMessageActionReceiver extends BroadcastReceiver {
    private static final String TAG = "FlickMsgAction";
    public static final String ACTION_QUICK_REPLY = "com.faratech.flick.ACTION_QUICK_REPLY";
    public static final String ACTION_MARK_READ = "com.faratech.flick.ACTION_MARK_READ";
    public static final String ACTION_MESSAGE_SYNC = "com.faratech.flick.MESSAGE_ACTION_SYNC";
    public static final String KEY_TEXT_REPLY = "flick_key_text_reply";
    public static final String BRIDGE_PREFS = "flick_auth_bridge";

    private static final ExecutorService EXECUTOR = Executors.newSingleThreadExecutor();

    @Override
    public void onReceive(Context context, Intent intent) {
        if (context == null || intent == null) return;
        final Context appCtx = context.getApplicationContext();
        final String action = intent.getAction();
        final int notifId = intent.getIntExtra("notif_id", 0);
        final String conversationId = safeStr(intent.getStringExtra("conversation_id"));
        final String groupId = safeStr(intent.getStringExtra("group_id"));
        final String senderId = safeStr(intent.getStringExtra("sender_id"));
        final boolean isGroup = intent.getBooleanExtra("is_group", false) || !groupId.isEmpty();

        if (ACTION_MARK_READ.equals(action)) {
            final PendingResult pending = goAsync();
            EXECUTOR.execute(() -> {
                try {
                    performMarkRead(appCtx, isGroup, groupId, senderId, conversationId);
                    cancelNotification(appCtx, notifId);
                    emitSyncBroadcast(appCtx, "mark_read", conversationId, groupId, senderId);
                } catch (Throwable t) {
                    Log.w(TAG, "Mark read failed: " + t.getMessage());
                    cancelNotification(appCtx, notifId);
                } finally {
                    pending.finish();
                }
            });
            return;
        }

        if (ACTION_QUICK_REPLY.equals(action)) {
            Bundle remoteInput = RemoteInput.getResultsFromIntent(intent);
            CharSequence rawReply = remoteInput != null ? remoteInput.getCharSequence(KEY_TEXT_REPLY) : null;
            final String replyText = rawReply != null ? rawReply.toString().trim() : "";
            if (replyText.isEmpty()) {
                return;
            }

            final PendingResult pending = goAsync();
            EXECUTOR.execute(() -> {
                boolean sent = false;
                try {
                    sent = performQuickReply(appCtx, isGroup, groupId, senderId, replyText);
                } catch (Throwable t) {
                    Log.w(TAG, "Quick reply request failed: " + t.getMessage());
                } finally {
                    try {
                        updateNotificationAfterReply(appCtx, notifId, sent);
                        if (sent) {
                            emitSyncBroadcast(appCtx, "quick_reply", conversationId, groupId, senderId);
                        }
                    } catch (Throwable ignored) {}
                    pending.finish();
                }
            });
        }
    }

    private static boolean performQuickReply(
        Context ctx,
        boolean isGroup,
        String groupId,
        String recipientId,
        String replyText
    ) throws Exception {
        SharedPreferences prefs = ctx.getSharedPreferences(BRIDGE_PREFS, Context.MODE_PRIVATE);
        String supabaseUrl = safeStr(prefs.getString("supabase_url", "")).replaceAll("/+$", "");
        String anonKey = safeStr(prefs.getString("supabase_anon_key", ""));
        String accessToken = safeStr(prefs.getString("access_token", ""));
        String myUserId = safeStr(prefs.getString("user_id", ""));

        if (supabaseUrl.isEmpty() || !supabaseUrl.startsWith("https://") || anonKey.isEmpty() || accessToken.isEmpty() || myUserId.isEmpty()) {
            Log.w(TAG, "Auth bridge unavailable for quick reply; user must open Flick.");
            return false;
        }

        String endpoint;
        JSONObject payload = new JSONObject();
        if (isGroup && !groupId.isEmpty()) {
            endpoint = supabaseUrl + "/rest/v1/group_messages";
            payload.put("group_id", groupId);
            payload.put("sender_id", myUserId);
            payload.put("content", replyText);
        } else if (!recipientId.isEmpty()) {
            endpoint = supabaseUrl + "/rest/v1/messages";
            payload.put("sender_id", myUserId);
            payload.put("recipient_id", recipientId);
            payload.put("content", replyText);
        } else {
            return false;
        }

        HttpURLConnection conn = null;
        try {
            URL url = new URL(endpoint);
            conn = (HttpURLConnection) url.openConnection();
            conn.setRequestMethod("POST");
            conn.setConnectTimeout(8000);
            conn.setReadTimeout(10000);
            conn.setDoOutput(true);
            conn.setRequestProperty("Content-Type", "application/json; charset=utf-8");
            conn.setRequestProperty("apikey", anonKey);
            conn.setRequestProperty("Authorization", "Bearer " + accessToken);
            conn.setRequestProperty("Prefer", "return=minimal");

            byte[] body = payload.toString().getBytes(StandardCharsets.UTF_8);
            try (OutputStream os = conn.getOutputStream()) {
                os.write(body);
            }
            int code = conn.getResponseCode();
            return code >= 200 && code < 300;
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    private static void performMarkRead(
        Context ctx,
        boolean isGroup,
        String groupId,
        String senderId,
        String conversationId
    ) throws Exception {
        SharedPreferences prefs = ctx.getSharedPreferences(BRIDGE_PREFS, Context.MODE_PRIVATE);
        String supabaseUrl = safeStr(prefs.getString("supabase_url", "")).replaceAll("/+$", "");
        String anonKey = safeStr(prefs.getString("supabase_anon_key", ""));
        String accessToken = safeStr(prefs.getString("access_token", ""));
        String myUserId = safeStr(prefs.getString("user_id", ""));

        if (supabaseUrl.isEmpty() || !supabaseUrl.startsWith("https://") || anonKey.isEmpty() || accessToken.isEmpty() || myUserId.isEmpty()) {
            return;
        }

        if (!isGroup && !senderId.isEmpty()) {
            String endpoint = supabaseUrl +
                "/rest/v1/messages?sender_id=eq." + java.net.URLEncoder.encode(senderId, "UTF-8") +
                "&recipient_id=eq." + java.net.URLEncoder.encode(myUserId, "UTF-8") +
                "&read_at=is.null";
            patchJson(endpoint, anonKey, accessToken, "{\"read_at\":\"" + java.time.Instant.now().toString() + "\"}");
        } else if (isGroup && !groupId.isEmpty()) {
            String endpoint = supabaseUrl +
                "/rest/v1/group_members?group_id=eq." + java.net.URLEncoder.encode(groupId, "UTF-8") +
                "&user_id=eq." + java.net.URLEncoder.encode(myUserId, "UTF-8");
            patchJson(endpoint, anonKey, accessToken, "{\"last_read_at\":\"" + java.time.Instant.now().toString() + "\"}");
        }
    }

    private static void patchJson(String endpoint, String anonKey, String accessToken, String jsonBody) {
        HttpURLConnection conn = null;
        try {
            URL url = new URL(endpoint);
            conn = (HttpURLConnection) url.openConnection();
            conn.setRequestMethod("PATCH");
            conn.setConnectTimeout(6000);
            conn.setReadTimeout(8000);
            conn.setDoOutput(true);
            conn.setRequestProperty("Content-Type", "application/json; charset=utf-8");
            conn.setRequestProperty("apikey", anonKey);
            conn.setRequestProperty("Authorization", "Bearer " + accessToken);
            conn.setRequestProperty("Prefer", "return=minimal");
            byte[] body = jsonBody.getBytes(StandardCharsets.UTF_8);
            try (OutputStream os = conn.getOutputStream()) {
                os.write(body);
            }
            conn.getResponseCode();
        } catch (Throwable ignored) {
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    private static void updateNotificationAfterReply(Context ctx, int notifId, boolean sent) {
        if (notifId == 0) return;
        NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null) return;
        if (sent) {
            nm.cancel(notifId);
            return;
        }
        NotificationCompat.Builder failed = new NotificationCompat.Builder(ctx, FlickNotificationChannels.CHANNEL_MESSAGES)
            .setSmallIcon(R.drawable.ic_notif_message)
            .setContentTitle("Reply could not be sent")
            .setContentText("Open Flick to send your message.")
            .setAutoCancel(true)
            .setTimeoutAfter(8000L);
        nm.notify(notifId, failed.build());
    }

    private static void cancelNotification(Context ctx, int notifId) {
        if (notifId == 0) return;
        try {
            NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm != null) nm.cancel(notifId);
        } catch (Throwable ignored) {}
    }

    private static void emitSyncBroadcast(Context ctx, String type, String conversationId, String groupId, String senderId) {
        try {
            Intent b = new Intent(ACTION_MESSAGE_SYNC);
            b.setPackage(ctx.getPackageName());
            b.putExtra("action", type);
            b.putExtra("conversation_id", conversationId);
            b.putExtra("group_id", groupId);
            b.putExtra("sender_id", senderId);
            ctx.sendBroadcast(b);
        } catch (Throwable ignored) {}
    }

    public static void saveAuthBridge(Context ctx, String supabaseUrl, String anonKey, String accessToken, String userId) {
        if (ctx == null) return;
        try {
            SharedPreferences prefs = ctx.getApplicationContext().getSharedPreferences(BRIDGE_PREFS, Context.MODE_PRIVATE);
            prefs.edit()
                .putString("supabase_url", safeStr(supabaseUrl))
                .putString("supabase_anon_key", safeStr(anonKey))
                .putString("access_token", safeStr(accessToken))
                .putString("user_id", safeStr(userId))
                .apply();
        } catch (Throwable ignored) {}
    }

    public static void clearAuthBridge(Context ctx) {
        if (ctx == null) return;
        try {
            SharedPreferences prefs = ctx.getApplicationContext().getSharedPreferences(BRIDGE_PREFS, Context.MODE_PRIVATE);
            prefs.edit().clear().apply();
        } catch (Throwable ignored) {}
    }

    private static String safeStr(String s) {
        return s == null ? "" : s.trim();
    }
}
