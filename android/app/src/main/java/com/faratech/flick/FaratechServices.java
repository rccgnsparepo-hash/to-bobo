package com.faratech.flick;

import android.app.Notification;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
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
 *   notification while signed in.
 * - Uses START_STICKY while active so Android restarts it after transient memory pressure,
 *   and immediately stops when disabled or on logout.
 * - Holds a battery-friendly FlickNetworkMonitor so validated connectivity restoration
 *   re-checks OneSignal and enqueues expedited WorkManager sync even when no UI is visible.
 * - Uses NO microphone, camera, or location permissions and NO permanent wake locks.
 */
public class FaratechServices extends Service {
    private static final String TAG = "FaratechServices";
    private static final String BG_PREFS = "flick_background_prefs";
    private static final int NOTIFICATION_ID = 41001;

    private static volatile boolean running = false;
    private FlickNetworkMonitor networkMonitor;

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
            // Android 12–15+ ForegroundServiceStartNotAllowedException is expected from restricted states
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

    private boolean shouldStayActive() {
        try {
            SharedPreferences prefs = getApplicationContext().getSharedPreferences(BG_PREFS, Context.MODE_PRIVATE);
            return prefs.getBoolean("userLoggedIn", false)
                && prefs.getBoolean("backgroundSyncEnabled", true)
                && prefs.getBoolean("ongoingStatusEnabled", false);
        } catch (Throwable ignored) {
            return false;
        }
    }

    @Override
    public void onCreate() {
        super.onCreate();
        Context appCtx = getApplicationContext();
        FlickNotificationChannels.ensureAll(appCtx);

        if (!shouldStayActive()) {
            running = false;
            stopSelf();
            return;
        }

        running = true;
        promoteToForeground();

        // Keep validated connectivity listener alive even when MainActivity is closed
        if (networkMonitor == null) {
            networkMonitor = new FlickNetworkMonitor(appCtx, null);
            networkMonitor.register();
        }

        try {
            SharedPreferences prefs = appCtx.getSharedPreferences(BG_PREFS, Context.MODE_PRIVATE);
            boolean dataSaving = prefs.getBoolean("dataSavingMode", false);
            FlickSyncWorker.schedulePeriodicSync(appCtx, dataSaving);
            FlickOneSignalManager.ensureBootOptIn(appCtx);
        } catch (Throwable t) {
            Log.w(TAG, "Service init hook failed: " + t.getMessage());
        }
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (!shouldStayActive()) {
            running = false;
            stopSelf();
            return START_NOT_STICKY;
        }
        running = true;
        promoteToForeground();
        return START_STICKY;
    }

    @Override
    public void onDestroy() {
        running = false;
        if (networkMonitor != null) {
            networkMonitor.unregister();
            networkMonitor = null;
        }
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
            running = false;
            stopSelf();
        }
    }
}
