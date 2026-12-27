package com.faratech.faraflick;

import android.app.AlarmManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.IBinder;
import android.os.SystemClock;
import android.util.Log;
import androidx.core.app.NotificationCompat;
import androidx.core.content.ContextCompat;
import java.lang.reflect.Method;

/**
 * Faratech Services — lightweight persistent background service for Flick.
 * Keeps native push readiness active even when Flick is closed or after device reboot,
 * similar to Meta Services running quietly in memory.
 */
public class FaratechServices extends Service {
    private static final String TAG = "FaratechServices";
    private static final String CHANNEL_ID = "faratech_services";
    private static final int NOTIFICATION_ID = 41001;
    private static final String ONESIGNAL_APP_ID = "050ecfbd-c43d-453d-a578-2f3ece4649ea";

    private static volatile boolean running = false;

    public static boolean isServiceRunning() {
        return running;
    }

    public static void startSafely(Context context) {
        if (context == null) return;
        Context appCtx = context.getApplicationContext();
        try {
            Intent intent = new Intent(appCtx, FaratechServices.class);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                ContextCompat.startForegroundService(appCtx, intent);
            } else {
                appCtx.startService(intent);
            }
        } catch (Throwable t) {
            Log.w(TAG, "Unable to start Faratech Services right now: " + t.getMessage());
        }
    }

    @Override
    public void onCreate() {
        super.onCreate();
        running = true;
        ensureNotificationChannel();
        promoteToForeground();
        ensureOneSignalReady();
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        running = true;
        promoteToForeground();
        ensureOneSignalReady();
        return START_STICKY;
    }

    @Override
    public void onTaskRemoved(Intent rootIntent) {
        super.onTaskRemoved(rootIntent);
        // Schedule a quick restart so push readiness survives swiping Flick from recents
        try {
            Intent restartIntent = new Intent(getApplicationContext(), FaratechServices.class);
            int piFlags = PendingIntent.FLAG_ONE_SHOT;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                piFlags |= PendingIntent.FLAG_IMMUTABLE;
            }
            PendingIntent pendingIntent = PendingIntent.getService(
                getApplicationContext(),
                41002,
                restartIntent,
                piFlags
            );
            AlarmManager alarmManager = (AlarmManager) getSystemService(Context.ALARM_SERVICE);
            if (alarmManager != null) {
                alarmManager.set(
                    AlarmManager.ELAPSED_REALTIME_WAKEUP,
                    SystemClock.elapsedRealtime() + 2500,
                    pendingIntent
                );
            }
        } catch (Throwable ignored) {}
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

    private void ensureNotificationChannel() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        try {
            NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm == null) return;
            NotificationChannel existing = nm.getNotificationChannel(CHANNEL_ID);
            if (existing != null) return;

            NotificationChannel channel = new NotificationChannel(
                CHANNEL_ID,
                getString(R.string.faratech_services_channel),
                NotificationManager.IMPORTANCE_MIN
            );
            channel.setDescription(getString(R.string.faratech_services_desc));
            channel.setShowBadge(false);
            channel.enableLights(false);
            channel.enableVibration(false);
            channel.setSound(null, null);
            nm.createNotificationChannel(channel);
        } catch (Throwable ignored) {}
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

            Notification notification = new NotificationCompat.Builder(this, CHANNEL_ID)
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
        }
    }

    private void ensureOneSignalReady() {
        try {
            Context appCtx = getApplicationContext();
            Class<?> osClass = Class.forName("com.onesignal.OneSignal");
            try {
                Method initMethod = osClass.getMethod("initWithContext", Context.class, String.class);
                initMethod.invoke(null, appCtx, ONESIGNAL_APP_ID);
            } catch (Throwable ignored) {
                try {
                    Method initOnlyCtx = osClass.getMethod("initWithContext", Context.class);
                    initOnlyCtx.invoke(null, appCtx);
                } catch (Throwable ignoredInner) {}
            }

            Method getUser = osClass.getMethod("getUser");
            Object user = getUser.invoke(null);
            if (user != null) {
                Method getPushSub = user.getClass().getMethod("getPushSubscription");
                Object pushSub = getPushSub.invoke(user);
                if (pushSub != null) {
                    Method optIn = pushSub.getClass().getMethod("optIn");
                    optIn.invoke(pushSub);
                }
            }
        } catch (Throwable ignored) {
            // Safe no-op if OneSignal SDK is not linked in this build
        }
    }
}
