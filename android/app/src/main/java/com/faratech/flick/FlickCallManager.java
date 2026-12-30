package com.faratech.flick;

import android.app.Notification;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.media.AudioAttributes;
import android.media.AudioManager;
import android.media.MediaPlayer;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.os.VibrationEffect;
import android.os.Vibrator;
import android.os.VibratorManager;
import android.util.Log;
import androidx.core.app.NotificationCompat;
import androidx.core.app.Person;
import java.util.HashSet;
import java.util.Set;
import org.json.JSONObject;

/**
 * Native Android Incoming Call Manager for Flick.
 *
 * Responsibilities:
 * - Validates call invite freshness (expires_at) & prevents duplicate or resurrected rings.
 * - Renders high-priority calls_v2 NotificationCompat.CallStyle.forIncomingCall with
 *   full-screen lock-screen intent and native Answer / Decline actions.
 * - Plays looping flick_call ringtone + vibration respecting device ringer mode.
 * - Persists pending Answer/Decline actions across cold start into MainActivity.
 */
public final class FlickCallManager {
    private static final String TAG = "FlickCallMgr";
    public static final int INCOMING_CALL_NOTIF_ID = 53001;
    public static final int MISSED_CALL_NOTIF_ID = 53002;
    public static final String ACTION_DISMISS_CALL_UI = "com.faratech.flick.ACTION_DISMISS_CALL_UI";
    public static final String ACTION_NATIVE_CALL_EVENT = "com.faratech.flick.ACTION_NATIVE_CALL_EVENT";
    public static final String ACTION_INCOMING_CALL_POPUP = "com.faratech.flick.ACTION_INCOMING_CALL_POPUP";

    private static final String PREFS = "flick_call_state_v1";
    private static final String KEY_TERMINATED = "terminated_call_ids";
    private static final String KEY_ACTIVE_CALL_ID = "active_incoming_call_id";
    private static final String KEY_PENDING_ACTION = "pending_call_action_json";
    private static final long DEFAULT_RING_TIMEOUT_MS = 45_000L;

    private static final Handler MAIN_HANDLER = new Handler(Looper.getMainLooper());
    private static MediaPlayer ringPlayer;
    private static Vibrator activeVibrator;
    private static String currentRingingCallId;
    private static Runnable timeoutRunnable;

    private FlickCallManager() {}

    public static boolean canUseFullScreenIntent(Context context) {
        if (context == null) return false;
        if (Build.VERSION.SDK_INT >= 34) {
            try {
                NotificationManager nm =
                    (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
                return nm != null && nm.canUseFullScreenIntent();
            } catch (Throwable ignored) {
                return false;
            }
        }
        return true;
    }

    public static synchronized boolean isCallTerminated(Context context, String callId) {
        if (callId == null || callId.trim().isEmpty()) return true;
        try {
            SharedPreferences prefs = context.getApplicationContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
            Set<String> set = prefs.getStringSet(KEY_TERMINATED, null);
            return set != null && set.contains(callId.trim());
        } catch (Throwable ignored) {
            return false;
        }
    }

    public static synchronized void markCallTerminated(Context context, String callId) {
        if (context == null || callId == null || callId.trim().isEmpty()) return;
        try {
            SharedPreferences prefs = context.getApplicationContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
            Set<String> existing = prefs.getStringSet(KEY_TERMINATED, null);
            Set<String> next = new HashSet<>();
            if (existing != null) {
                // Keep bounded set of recent terminal call IDs
                int count = 0;
                for (String id : existing) {
                    if (count++ >= 60) break;
                    next.add(id);
                }
            }
            next.add(callId.trim());
            prefs.edit().putStringSet(KEY_TERMINATED, next).apply();
        } catch (Throwable ignored) {}
    }

    public static synchronized void savePendingCallAction(Context context, JSONObject action) {
        if (context == null || action == null) return;
        try {
            SharedPreferences prefs = context.getApplicationContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
            prefs.edit().putString(KEY_PENDING_ACTION, action.toString()).apply();
            Intent notify = new Intent(ACTION_NATIVE_CALL_EVENT);
            notify.setPackage(context.getPackageName());
            context.sendBroadcast(notify);
        } catch (Throwable ignored) {}
    }

    public static synchronized String consumePendingCallAction(Context context) {
        if (context == null) return "";
        try {
            SharedPreferences prefs = context.getApplicationContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
            String raw = prefs.getString(KEY_PENDING_ACTION, "");
            if (raw != null && !raw.isEmpty()) {
                prefs.edit().remove(KEY_PENDING_ACTION).apply();
                return raw;
            }
        } catch (Throwable ignored) {}
        return "";
    }

    public static synchronized void handleIncomingCallPush(Context context, JSONObject callObj) {
        if (context == null || callObj == null) return;
        Context appCtx = context.getApplicationContext();

        String callId = callObj.optString("call_id", "").trim();
        if (callId.isEmpty()) {
            Log.w(TAG, "Ignoring incoming call push missing call_id");
            return;
        }

        if (isCallTerminated(appCtx, callId)) {
            Log.i(TAG, "Ignoring already-terminated call_id=" + callId);
            return;
        }

        long now = System.currentTimeMillis();
        long expiresAt = callObj.optLong("expires_at", now + DEFAULT_RING_TIMEOUT_MS);
        long remainingMs = expiresAt - now;
        if (remainingMs <= 1500L) {
            Log.i(TAG, "Ignoring expired incoming call_id=" + callId);
            markCallTerminated(appCtx, callId);
            return;
        }
        if (remainingMs > DEFAULT_RING_TIMEOUT_MS) {
            remainingMs = DEFAULT_RING_TIMEOUT_MS;
        }

        // Prevent duplicate ring/popup for the exact same active call
        if (callId.equals(currentRingingCallId)) {
            Log.i(TAG, "Call already ringing locally for call_id=" + callId);
            return;
        }

        String callType = "video".equalsIgnoreCase(callObj.optString("call_type", "audio"))
            ? "video"
            : "audio";
        String callerId = callObj.optString("caller_id", "").trim();
        String callerName = callObj.optString("caller_name", "Flick User").trim();
        if (callerName.isEmpty()) callerName = "Flick User";
        String callerHandle = callObj.optString("caller_handle", "").trim();
        String callerAvatar = callObj.optString("caller_avatar_url", "").trim();

        currentRingingCallId = callId;
        appCtx.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            .edit()
            .putString(KEY_ACTIVE_CALL_ID, callId)
            .apply();

        FlickNotificationChannels.ensureAll(appCtx);

        // Full-screen lock-screen incoming call UI intent
        Intent fullScreenIntent = new Intent(appCtx, IncomingCallActivity.class);
        fullScreenIntent.setFlags(
            Intent.FLAG_ACTIVITY_NEW_TASK
                | Intent.FLAG_ACTIVITY_SINGLE_TOP
                | Intent.FLAG_ACTIVITY_NO_USER_ACTION
        );
        fullScreenIntent.putExtra("call_id", callId);
        fullScreenIntent.putExtra("call_type", callType);
        fullScreenIntent.putExtra("caller_id", callerId);
        fullScreenIntent.putExtra("caller_name", callerName);
        fullScreenIntent.putExtra("caller_handle", callerHandle);
        fullScreenIntent.putExtra("caller_avatar_url", callerAvatar);
        fullScreenIntent.putExtra("expires_at", expiresAt);

        int piFlags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            piFlags |= PendingIntent.FLAG_IMMUTABLE;
        }
        PendingIntent fullScreenPi = PendingIntent.getActivity(
            appCtx,
            INCOMING_CALL_NOTIF_ID,
            fullScreenIntent,
            piFlags
        );

        PendingIntent answerPi = buildActionPendingIntent(
            appCtx,
            FlickCallActionReceiver.ACTION_ANSWER,
            53101,
            callId,
            callType,
            callerId,
            callerName,
            callerHandle,
            callerAvatar
        );

        PendingIntent declinePi = buildActionPendingIntent(
            appCtx,
            FlickCallActionReceiver.ACTION_DECLINE,
            53102,
            callId,
            callType,
            callerId,
            callerName,
            callerHandle,
            callerAvatar
        );

        String subtitle = "video".equals(callType) ? "Incoming Flick video call" : "Incoming Flick voice call";

        Person callerPerson = new Person.Builder()
            .setName(callerName)
            .setImportant(true)
            .build();

        NotificationCompat.Builder builder = new NotificationCompat.Builder(
            appCtx,
            FlickNotificationChannels.CHANNEL_CALLS
        )
            .setSmallIcon(R.drawable.ic_stat_onesignal_default)
            .setColor(android.graphics.Color.parseColor("#C5E863"))
            .setContentTitle(callerName)
            .setContentText(subtitle)
            .setPriority(NotificationCompat.PRIORITY_MAX)
            .setCategory(NotificationCompat.CATEGORY_CALL)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setOngoing(true)
            .setAutoCancel(false)
            .setOnlyAlertOnce(false)
            .setVibrate(new long[] { 0, 500, 300, 500 })
            .setTimeoutAfter(remainingMs)
            .setContentIntent(fullScreenPi)
            .setFullScreenIntent(fullScreenPi, true);

        try {
            builder.setStyle(
                NotificationCompat.CallStyle.forIncomingCall(callerPerson, declinePi, answerPi)
                    .setIsVideo("video".equals(callType))
            );
        } catch (Throwable ignored) {
            builder.addAction(0, "Decline", declinePi);
            builder.addAction(0, "Answer", answerPi);
        }

        NotificationManager nm = (NotificationManager) appCtx.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm != null) {
            Notification notif = builder.build();
            notif.flags |= Notification.FLAG_INSISTENT;
            nm.notify(INCOMING_CALL_NOTIF_ID, notif);
        }

        // Notify running MainActivity immediately so in-app GlobalIncomingCallOverlay drops down
        try {
            Intent popup = new Intent(ACTION_INCOMING_CALL_POPUP);
            popup.setPackage(appCtx.getPackageName());
            popup.putExtra("call_id", callId);
            popup.putExtra("call_type", callType);
            popup.putExtra("caller_id", callerId);
            popup.putExtra("caller_name", callerName);
            popup.putExtra("caller_handle", callerHandle);
            popup.putExtra("caller_avatar_url", callerAvatar);
            popup.putExtra("created_at", now);
            appCtx.sendBroadcast(popup);
        } catch (Throwable ignored) {}

        // Trigger full-screen IncomingCallActivity immediately if permitted (handles locked / background screen)
        if (canUseFullScreenIntent(appCtx)) {
            try {
                android.os.PowerManager pm = (android.os.PowerManager) appCtx.getSystemService(Context.POWER_SERVICE);
                boolean screenOff = pm != null && !pm.isInteractive();
                if (screenOff) {
                    appCtx.startActivity(fullScreenIntent);
                }
            } catch (Throwable ignored) {}
        }

        startRingtoneAndVibration(appCtx);

        // Schedule strict auto-timeout so phone never rings forever
        final String scheduledCallId = callId;
        final String scheduledCallerName = callerName;
        final String scheduledCallType = callType;
        final String scheduledCallerId = callerId;
        if (timeoutRunnable != null) {
            MAIN_HANDLER.removeCallbacks(timeoutRunnable);
        }
        timeoutRunnable = () -> {
            if (scheduledCallId.equals(currentRingingCallId)) {
                dismissIncomingCall(appCtx, scheduledCallId, true);
                postMissedCallNotification(appCtx, scheduledCallerId, scheduledCallerName, scheduledCallType);
            }
        };
        MAIN_HANDLER.postDelayed(timeoutRunnable, remainingMs);
    }

    public static synchronized void dismissIncomingCall(
        Context context,
        String callId,
        boolean markTerminal
    ) {
        if (context == null) return;
        Context appCtx = context.getApplicationContext();

        if (markTerminal && callId != null && !callId.trim().isEmpty()) {
            markCallTerminated(appCtx, callId);
        }

        String activeId = appCtx.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            .getString(KEY_ACTIVE_CALL_ID, "");
        boolean matches =
            callId == null ||
            callId.trim().isEmpty() ||
            callId.equals(currentRingingCallId) ||
            callId.equals(activeId);

        if (!matches) return;

        stopRingtoneAndVibration();
        if (timeoutRunnable != null) {
            MAIN_HANDLER.removeCallbacks(timeoutRunnable);
            timeoutRunnable = null;
        }
        currentRingingCallId = null;
        appCtx.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            .edit()
            .remove(KEY_ACTIVE_CALL_ID)
            .apply();

        try {
            NotificationManager nm = (NotificationManager) appCtx.getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm != null) {
                nm.cancel(INCOMING_CALL_NOTIF_ID);
            }
        } catch (Throwable ignored) {}

        try {
            Intent dismiss = new Intent(ACTION_DISMISS_CALL_UI);
            dismiss.setPackage(appCtx.getPackageName());
            dismiss.putExtra("call_id", callId != null ? callId : "");
            appCtx.sendBroadcast(dismiss);
        } catch (Throwable ignored) {}
    }

    public static void postMissedCallNotification(
        Context context,
        String callerId,
        String callerName,
        String callType
    ) {
        try {
            Context appCtx = context.getApplicationContext();
            FlickNotificationChannels.ensureAll(appCtx);
            Intent tap = new Intent(appCtx, MainActivity.class);
            tap.setAction(Intent.ACTION_VIEW);
            String path = (callerId != null && !callerId.isEmpty())
                ? "messages/" + callerId
                : "space?tab=calls";
            tap.setData(Uri.parse("flick://" + path));
            tap.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
            int flags = PendingIntent.FLAG_UPDATE_CURRENT;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                flags |= PendingIntent.FLAG_IMMUTABLE;
            }
            PendingIntent pi = PendingIntent.getActivity(appCtx, MISSED_CALL_NOTIF_ID, tap, flags);

            String label = "video".equals(callType) ? "Missed video call" : "Missed voice call";
            NotificationCompat.Builder b = new NotificationCompat.Builder(
                appCtx,
                FlickNotificationChannels.CHANNEL_CALLS
            )
                .setSmallIcon(R.drawable.ic_stat_onesignal_default)
                .setColor(android.graphics.Color.parseColor("#C5E863"))
                .setContentTitle(label)
                .setContentText((callerName != null && !callerName.isEmpty() ? callerName : "Someone") + " tried to reach you")
                .setAutoCancel(true)
                .setPriority(NotificationCompat.PRIORITY_HIGH)
                .setCategory(NotificationCompat.CATEGORY_MISSED_CALL)
                .setContentIntent(pi);

            NotificationManager nm = (NotificationManager) appCtx.getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm != null) {
                nm.notify(MISSED_CALL_NOTIF_ID, b.build());
            }
        } catch (Throwable ignored) {}
    }

    private static PendingIntent buildActionPendingIntent(
        Context ctx,
        String action,
        int requestCode,
        String callId,
        String callType,
        String callerId,
        String callerName,
        String callerHandle,
        String callerAvatar
    ) {
        Intent intent = new Intent(ctx, FlickCallActionReceiver.class);
        intent.setAction(action);
        intent.putExtra("call_id", callId);
        intent.putExtra("call_type", callType);
        intent.putExtra("caller_id", callerId);
        intent.putExtra("caller_name", callerName);
        intent.putExtra("caller_handle", callerHandle);
        intent.putExtra("caller_avatar_url", callerAvatar);
        int flags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            flags |= PendingIntent.FLAG_IMMUTABLE;
        }
        return PendingIntent.getBroadcast(ctx, requestCode, intent, flags);
    }

    private static void startRingtoneAndVibration(Context appCtx) {
        stopRingtoneAndVibration();
        try {
            AudioManager am = (AudioManager) appCtx.getSystemService(Context.AUDIO_SERVICE);
            int mode = am != null ? am.getRingerMode() : AudioManager.RINGER_MODE_NORMAL;

            if (mode == AudioManager.RINGER_MODE_NORMAL) {
                Uri soundUri = Uri.parse("android.resource://" + appCtx.getPackageName() + "/" + R.raw.flick_call);
                MediaPlayer mp = new MediaPlayer();
                mp.setAudioAttributes(
                    new AudioAttributes.Builder()
                        .setUsage(AudioAttributes.USAGE_NOTIFICATION_RINGTONE)
                        .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                        .build()
                );
                mp.setDataSource(appCtx, soundUri);
                mp.setLooping(true);
                mp.prepare();
                mp.start();
                ringPlayer = mp;
            }

            if (mode != AudioManager.RINGER_MODE_SILENT) {
                Vibrator v;
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                    VibratorManager vm = (VibratorManager) appCtx.getSystemService(Context.VIBRATOR_MANAGER_SERVICE);
                    v = vm != null ? vm.getDefaultVibrator() : null;
                } else {
                    v = (Vibrator) appCtx.getSystemService(Context.VIBRATOR_SERVICE);
                }
                if (v != null && v.hasVibrator()) {
                    long[] pattern = new long[] { 0, 700, 500, 700, 1200 };
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                        v.vibrate(VibrationEffect.createWaveform(pattern, 0));
                    } else {
                        v.vibrate(pattern, 0);
                    }
                    activeVibrator = v;
                }
            }
        } catch (Throwable t) {
            Log.w(TAG, "Ringtone/vibration start error: " + t.getMessage());
        }
    }

    public static synchronized void stopRingtoneAndVibration() {
        try {
            if (ringPlayer != null) {
                if (ringPlayer.isPlaying()) ringPlayer.stop();
                ringPlayer.reset();
                ringPlayer.release();
                ringPlayer = null;
            }
        } catch (Throwable ignored) {
            ringPlayer = null;
        }
        try {
            if (activeVibrator != null) {
                activeVibrator.cancel();
                activeVibrator = null;
            }
        } catch (Throwable ignored) {
            activeVibrator = null;
        }
    }
}
