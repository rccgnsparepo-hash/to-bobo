package com.faratech.faraflick;

import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.util.Log;
import androidx.annotation.NonNull;
import androidx.work.BackoffPolicy;
import androidx.work.Constraints;
import androidx.work.Data;
import androidx.work.ExistingPeriodicWorkPolicy;
import androidx.work.ExistingWorkPolicy;
import androidx.work.NetworkType;
import androidx.work.OneTimeWorkRequest;
import androidx.work.PeriodicWorkRequest;
import androidx.work.WorkManager;
import androidx.work.Worker;
import androidx.work.WorkerParameters;
import java.lang.reflect.Method;
import java.util.concurrent.TimeUnit;

/**
 * WorkManager-based deferred background sync worker for Flick.
 * Respects Doze mode, network constraints (or unmetered-only in data-saving mode),
 * exponential backoff, login state, and user background sync preferences.
 *
 * Never polls continuously, never logs sensitive message contents, and never uses
 * microphone, camera, or location permissions.
 */
public class FlickSyncWorker extends Worker {
    private static final String TAG = "FlickSyncWorker";
    private static final String PERIODIC_WORK_NAME = "flick_periodic_sync";
    private static final String IMMEDIATE_WORK_NAME = "flick_immediate_sync";
    private static final String BG_PREFS = "flick_background_prefs";
    private static final String ONESIGNAL_APP_ID = "050ecfbd-c43d-453d-a578-2f3ece4649ea";

    public static final String ACTION_SYNC_SIGNAL = "com.faratech.faraflick.ACTION_SYNC_SIGNAL";

    public FlickSyncWorker(@NonNull Context context, @NonNull WorkerParameters params) {
        super(context, params);
    }

    @NonNull
    @Override
    public Result doWork() {
        Context appCtx = getApplicationContext();
        SharedPreferences prefs = appCtx.getSharedPreferences(BG_PREFS, Context.MODE_PRIVATE);
        boolean syncEnabled = prefs.getBoolean("backgroundSyncEnabled", true);
        boolean loggedIn = prefs.getBoolean("userLoggedIn", false);

        if (!syncEnabled || !loggedIn) {
            return Result.success();
        }

        String reason = getInputData().getString("reason");
        Log.i(TAG, "Running deferred sync (reason=" + (reason != null ? reason : "periodic") + ")");

        try {
            // 1. Ensure notification channels exist after OS updates/reboots
            FlickNotificationChannels.ensureAll(appCtx);

            // 2. Ensure push registration remains opted-in safely via reflection
            ensurePushReadiness(appCtx);

            // 3. Notify active WebView (if running in memory) to flush offline outbox & reconcile missed events
            Intent signal = new Intent(ACTION_SYNC_SIGNAL);
            signal.setPackage(appCtx.getPackageName());
            signal.putExtra("reason", reason != null ? reason : "workmanager");
            appCtx.sendBroadcast(signal);

            prefs.edit().putLong("lastSyncAttemptMs", System.currentTimeMillis()).apply();
            return Result.success();
        } catch (Throwable t) {
            Log.w(TAG, "Recoverable background sync failure: " + t.getMessage());
            return Result.retry();
        }
    }

    private void ensurePushReadiness(Context appCtx) {
        try {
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

    public static void schedulePeriodicSync(Context context, boolean dataSavingMode) {
        if (context == null) return;
        try {
            Constraints constraints = new Constraints.Builder()
                .setRequiredNetworkType(dataSavingMode ? NetworkType.UNMETERED : NetworkType.CONNECTED)
                .setRequiresBatteryNotLow(dataSavingMode)
                .build();

            PeriodicWorkRequest request = new PeriodicWorkRequest.Builder(
                FlickSyncWorker.class,
                15,
                TimeUnit.MINUTES
            )
                .setConstraints(constraints)
                .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 30, TimeUnit.SECONDS)
                .setInputData(new Data.Builder().putString("reason", "periodic").build())
                .build();

            WorkManager.getInstance(context.getApplicationContext()).enqueueUniquePeriodicWork(
                PERIODIC_WORK_NAME,
                ExistingPeriodicWorkPolicy.UPDATE,
                request
            );
        } catch (Throwable t) {
            Log.w(TAG, "Failed to schedule periodic sync: " + t.getMessage());
        }
    }

    public static void enqueueImmediateSync(Context context, String reason, boolean dataSavingMode) {
        if (context == null) return;
        try {
            Constraints constraints = new Constraints.Builder()
                .setRequiredNetworkType(dataSavingMode ? NetworkType.UNMETERED : NetworkType.CONNECTED)
                .build();

            OneTimeWorkRequest request = new OneTimeWorkRequest.Builder(FlickSyncWorker.class)
                .setConstraints(constraints)
                .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 15, TimeUnit.SECONDS)
                .setInputData(new Data.Builder().putString("reason", reason != null ? reason : "manual").build())
                .build();

            WorkManager.getInstance(context.getApplicationContext()).enqueueUniqueWork(
                IMMEDIATE_WORK_NAME,
                ExistingWorkPolicy.REPLACE,
                request
            );
        } catch (Throwable t) {
            Log.w(TAG, "Failed to enqueue immediate sync: " + t.getMessage());
        }
    }

    public static void cancelAll(Context context) {
        if (context == null) return;
        try {
            WorkManager wm = WorkManager.getInstance(context.getApplicationContext());
            wm.cancelUniqueWork(PERIODIC_WORK_NAME);
            wm.cancelUniqueWork(IMMEDIATE_WORK_NAME);
        } catch (Throwable ignored) {}
    }
}
