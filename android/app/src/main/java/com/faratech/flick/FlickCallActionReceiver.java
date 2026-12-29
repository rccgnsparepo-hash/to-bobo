package com.faratech.flick;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import org.json.JSONObject;

/**
 * Handles native Android notification Answer / Decline / Hangup actions
 * even before the WebView boots.
 */
public class FlickCallActionReceiver extends BroadcastReceiver {
    public static final String ACTION_ANSWER = "com.faratech.flick.CALL_ACTION_ANSWER";
    public static final String ACTION_DECLINE = "com.faratech.flick.CALL_ACTION_DECLINE";
    public static final String ACTION_END_ACTIVE = "com.faratech.flick.CALL_ACTION_END_ACTIVE";

    @Override
    public void onReceive(Context context, Intent intent) {
        if (context == null || intent == null || intent.getAction() == null) return;
        String action = intent.getAction();
        String callId = safe(intent.getStringExtra("call_id"));
        String callType = safe(intent.getStringExtra("call_type"));
        if (callType.isEmpty()) callType = "audio";
        String callerId = safe(intent.getStringExtra("caller_id"));
        String callerName = safe(intent.getStringExtra("caller_name"));
        String callerHandle = safe(intent.getStringExtra("caller_handle"));
        String callerAvatar = safe(intent.getStringExtra("caller_avatar_url"));

        if (ACTION_END_ACTIVE.equals(action)) {
            FlickCallForegroundService.stopSafely(context);
            try {
                JSONObject obj = new JSONObject();
                obj.put("action", "end");
                obj.put("callId", callId);
                obj.put("callerId", callerId);
                obj.put("createdAt", System.currentTimeMillis());
                FlickCallManager.savePendingCallAction(context, obj);
            } catch (Throwable ignored) {}
            return;
        }

        if (ACTION_DECLINE.equals(action)) {
            FlickCallManager.dismissIncomingCall(context, callId, true);
            try {
                JSONObject obj = new JSONObject();
                obj.put("action", "decline");
                obj.put("callId", callId);
                obj.put("callType", callType);
                obj.put("callerId", callerId);
                obj.put("callerName", callerName);
                obj.put("callerHandle", callerHandle);
                obj.put("callerAvatar", callerAvatar);
                obj.put("createdAt", System.currentTimeMillis());
                FlickCallManager.savePendingCallAction(context, obj);
            } catch (Throwable ignored) {}
            return;
        }

        if (ACTION_ANSWER.equals(action)) {
            FlickCallManager.dismissIncomingCall(context, callId, false);
            try {
                JSONObject obj = new JSONObject();
                obj.put("action", "answer");
                obj.put("callId", callId);
                obj.put("callType", callType);
                obj.put("callerId", callerId);
                obj.put("callerName", callerName);
                obj.put("callerHandle", callerHandle);
                obj.put("callerAvatar", callerAvatar);
                obj.put("createdAt", System.currentTimeMillis());
                FlickCallManager.savePendingCallAction(context, obj);
            } catch (Throwable ignored) {}

            Intent main = new Intent(context, MainActivity.class);
            main.setAction(Intent.ACTION_VIEW);
            main.setData(Uri.parse("flick://messages/" + callerId));
            main.setFlags(
                Intent.FLAG_ACTIVITY_NEW_TASK
                    | Intent.FLAG_ACTIVITY_SINGLE_TOP
                    | Intent.FLAG_ACTIVITY_CLEAR_TOP
            );
            try {
                context.startActivity(main);
            } catch (Throwable ignored) {}
        }
    }

    private static String safe(String s) {
        return s == null ? "" : s.trim();
    }
}
