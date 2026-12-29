package com.faratech.flick;

import android.app.Notification;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.IBinder;
import android.util.Log;
import androidx.core.app.NotificationCompat;
import androidx.core.content.ContextCompat;

/**
 * Android 14+ compliant active-call foreground service (`phoneCall` type).
 * Keeps an ongoing call alive when the screen locks or the user switches apps,
 * and stops immediately when the call ends.
 */
public class FlickCallForegroundService extends Service {
    private static final String TAG = "FlickCallFGS";
    private static final int ACTIVE_CALL_NOTIF_ID = 53010;
    private static volatile boolean running = false;

    public static void startSafely(
        Context context,
        String callerName,
        String callType,
        String callId,
        String callerId
    ) {
        if (context == null) return;
        Context appCtx = context.getApplicationContext();
        Intent intent = new Intent(appCtx, FlickCallForegroundService.class);
        intent.putExtra("caller_name", callerName != null ? callerName : "Flick Call");
        intent.putExtra("call_type", callType != null ? callType : "audio");
        intent.putExtra("call_id", callId != null ? callId : "");
        intent.putExtra("caller_id", callerId != null ? callerId : "");
        try {
            ContextCompat.startForegroundService(appCtx, intent);
        } catch (Throwable t) {
            Log.w(TAG, "Unable to start active-call service: " + t.getMessage());
        }
    }

    public static void stopSafely(Context context) {
        if (context == null) return;
        try {
            context.getApplicationContext().stopService(
                new Intent(context.getApplicationContext(), FlickCallForegroundService.class)
            );
        } catch (Throwable ignored) {}
    }

    public static boolean isRunning() {
        return running;
    }

    @Override
    public void onCreate() {
        super.onCreate();
        FlickNotificationChannels.ensureAll(getApplicationContext());
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        String callerName = intent != null && intent.getStringExtra("caller_name") != null
            ? intent.getStringExtra("caller_name")
            : "Flick Call";
        String callType = intent != null && intent.getStringExtra("call_type") != null
            ? intent.getStringExtra("call_type")
            : "audio";
        String callId = intent != null && intent.getStringExtra("call_id") != null
            ? intent.getStringExtra("call_id")
            : "";
        String callerId = intent != null && intent.getStringExtra("caller_id") != null
            ? intent.getStringExtra("caller_id")
            : "";

        Intent tap = new Intent(this, MainActivity.class);
        tap.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        int piFlags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            piFlags |= PendingIntent.FLAG_IMMUTABLE;
        }
        PendingIntent openPi = PendingIntent.getActivity(this, ACTIVE_CALL_NOTIF_ID, tap, piFlags);

        Intent endIntent = new Intent(this, FlickCallActionReceiver.class);
        endIntent.setAction(FlickCallActionReceiver.ACTION_END_ACTIVE);
        endIntent.putExtra("call_id", callId);
        endIntent.putExtra("caller_id", callerId);
        PendingIntent endPi = PendingIntent.getBroadcast(this, 53103, endIntent, piFlags);

        Notification notif = new NotificationCompat.Builder(
            this,
            FlickNotificationChannels.CHANNEL_CALLS
        )
            .setSmallIcon(R.mipmap.ic_launcher)
            .setContentTitle(callerName)
            .setContentText("video".equalsIgnoreCase(callType) ? "Ongoing video call" : "Ongoing voice call")
            .setOngoing(true)
            .setSilent(true)
            .setCategory(NotificationCompat.CATEGORY_CALL)
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setContentIntent(openPi)
            .setUsesChronometer(true)
            .addAction(0, "End call", endPi)
            .build();

        try {
            if (Build.VERSION.SDK_INT >= 34) {
                startForeground(ACTIVE_CALL_NOTIF_ID, notif, ServiceInfo.FOREGROUND_SERVICE_TYPE_PHONE_CALL);
            } else {
                startForeground(ACTIVE_CALL_NOTIF_ID, notif);
            }
            running = true;
        } catch (Throwable t) {
            Log.w(TAG, "startForeground failed: " + t.getMessage());
            stopSelf();
        }
        return START_NOT_STICKY;
    }

    @Override
    public void onDestroy() {
        running = false;
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
