package com.faratech.flick;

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
import androidx.work.OutOfQuotaPolicy;
import androidx.work.PeriodicWorkRequest;
import androidx.work.WorkManager;
import androidx.work.Worker;
import androidx.work.WorkerParameters;
import java.util.concurrent.TimeUnit;

/**
 * WorkManager-based deferred background sync worker for Flick.
 * Respects Doze mode, network constraints (or unmetered-only in data-saving mode),
 * exponential backoff, login state, and user background sync preferences.
 *
 * Directly calls FlickOneSignalManager.ensureBootOptIn() to keep user identity
 * and FCM/OneSignal push opt-in healthy after restarts, updates, and connectivity loss.
 */
public class FlickSyncWorker extends Worker {
    private static final String TAG = "FlickSyncWorker";
    private static final String PERIODIC_WORK_NAME = "flick_periodic_sync";
    private static final String IMMEDIATE_WORK_NAME = "flick_immediate_sync";
    private static final String BG_PREFS = "flick_background_prefs";

    public static final String ACTION_SYNC_SIGNAL = "com.faratech.flick.ACTION_SYNC_SIGNAL";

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
        String resolvedReason = reason != null ? reason : "periodic";
        Log.i(TAG, "Running background sync (reason=" + resolvedReason + ")");

        try {
            // 1. Ensure versioned notification channels with custom sounds exist after OS updates/reboots
            FlickNotificationChannels.ensureAll(appCtx);

            // 2. Re-initialize OneSignal, re-bind persisted externalId if needed, and keep opted in
            FlickOneSignalManager.ensureBootOptIn(appCtx);

            // 3. Notify active WebView (if running in memory) to flush offline outbox & notify queue
            Intent signal = new Intent(ACTION_SYNC_SIGNAL);
            signal.setPackage(appCtx.getPackageName());
            signal.putExtra("reason", resolvedReason);
            appCtx.sendBroadcast(signal);

            prefs.edit()
                .putLong("lastSyncAttemptMs", System.currentTimeMillis())
                .putString("lastSyncReason", resolvedReason)
                .apply();
            return Result.success();
        } catch (Throwable t) {
            Log.w(TAG, "Recoverable background sync failure: " + t.getMessage());
            return Result.retry();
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

            OneTimeWorkRequest.Builder builder = new OneTimeWorkRequest.Builder(FlickSyncWorker.class)
                .setConstraints(constraints)
                .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 15, TimeUnit.SECONDS)
                .setInputData(new Data.Builder().putString("reason", reason != null ? reason : "manual").build());

            if (!dataSavingMode) {
                builder.setExpedited(OutOfQuotaPolicy.RUN_AS_NON_EXPEDITED_WORK_REQUEST);
            }

            // KEEP avoids canceling an in-flight sync when rapid connectivity signals arrive
            WorkManager.getInstance(context.getApplicationContext()).enqueueUniqueWork(
                IMMEDIATE_WORK_NAME,
                ExistingWorkPolicy.KEEP,
                builder.build()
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
