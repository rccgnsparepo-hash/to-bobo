package com.faratech.faraflick;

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
 * Faratech Services — optional, transparent Android foreground service for Flick.
 *
 * Strictly complies with Android 14+ / 15+ background execution rules:
 * - Only runs when the user explicitly enables the optional background activity status
 *   notification or while a legitimate foreground-eligible task (such as background upload)
 *   is in progress.
 * - Uses NO microphone, camera, or location permissions and NO permanent wake locks.
 * - Stops immediately and removes its ongoing notification when disabled or on logout.
 * - Relies on FCM/OneSignal push + WorkManager (FlickSyncWorker) for battery-efficient
 *   remote wakeups instead of AlarmManager respawn hacks or aggressive socket polling.
 */
public class FaratechServices extends Service {
    private static final String TAG = "FaratechServices";
    private static final int NOTIFICATION_ID = 41001;

    private static volatile boolean running = false;

    public static boolean isServiceRunning() {
        return running;
    }

    public static void startSafely(Context context) {
        if (context == null) return;
        Context appCtx = context.getApplicationContext();
        try {
            FlickNotificationChannels.ensureAll(appCtx);
            Intent intent = new Intent(appCtx, FaratechServices.class);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                ContextCompat.startForegroundService(appCtx, intent);
            } else {
                appCtx.startService(intent);
            }
        } catch (Throwable t) {
            // Android 12–15+ ForegroundServiceStartNotAllowedException is expected if called from restricted state
            Log.w(TAG, "Deferred start skipped by OS restriction: " + t.getMessage());
        }
    }

    public static void stopSafely(Context context) {
        if (context == null) return;
        try {
            Intent intent = new Intent(context.getApplicationContext(), FaratechServices.class);
            context.getApplicationContext().stopService(intent);
        } catch (Throwable ignored) {}
        running = false;
    }

    @Override
    public void onCreate() {
        super.onCreate();
        running = true;
        FlickNotificationChannels.ensureAll(getApplicationContext());
        promoteToForeground();
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        running = true;
        promoteToForeground();
        return START_NOT_STICKY;
    }

    @Override
    public void onDestroy() {
        running = false;
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
                stopForeground(STOP_FOREGROUND_REMOVE);
            } else {
                stopForeground(true);
            }
        } catch (Throwable ignored) {}
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    private void promoteToForeground() {
        try {
            Intent openIntent = new Intent(this, MainActivity.class);
            openIntent.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
            int piFlags = PendingIntent.FLAG_UPDATE_CURRENT;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                piFlags |= PendingIntent.FLAG_IMMUTABLE;
            }
            PendingIntent contentIntent = PendingIntent.getActivity(this, 41003, openIntent, piFlags);

            Notification notification = new NotificationCompat.Builder(
                this,
                FlickNotificationChannels.CHANNEL_BACKGROUND_STATUS
            )
                .setSmallIcon(R.mipmap.ic_launcher)
                .setContentTitle(getString(R.string.faratech_services_name))
                .setContentText(getString(R.string.faratech_services_desc))
                .setPriority(NotificationCompat.PRIORITY_MIN)
                .setCategory(NotificationCompat.CATEGORY_SERVICE)
                .setOngoing(true)
                .setSilent(true)
                .setShowWhen(false)
                .setContentIntent(contentIntent)
                .build();

            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                startForeground(
                    NOTIFICATION_ID,
                    notification,
                    ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC
                );
            } else {
                startForeground(NOTIFICATION_ID, notification);
            }
        } catch (Throwable t) {
            Log.w(TAG, "Foreground promotion skipped: " + t.getMessage());
            stopSelf();
        }
    }
}
