package com.faratech.flick;

import android.app.Activity;
import android.app.Notification;
import android.app.NotificationManager;
import android.content.Context;
import android.content.SharedPreferences;
import android.content.pm.ApplicationInfo;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.service.notification.StatusBarNotification;
import android.util.Log;
import com.onesignal.Continue;
import com.onesignal.OneSignal;
import com.onesignal.debug.LogLevel;
import com.onesignal.notifications.IPermissionObserver;
import com.onesignal.user.subscriptions.IPushSubscriptionObserver;
import com.onesignal.user.subscriptions.PushSubscriptionChangedState;
import java.lang.ref.WeakReference;
import java.util.concurrent.atomic.AtomicBoolean;
import org.json.JSONObject;

/**
 * Centralized OneSignal Android SDK v5 wrapper for Flick.
 * All direct native OneSignal SDK calls live inside this class.
 */
public final class FlickOneSignalManager {
    private static final String TAG = "FlickOneSignal";
    public static final String APP_ID = "050ecfbd-c43d-453d-a578-2f3ece4649ea";

    private static final String PREFS_NAME = "flick_onesignal_prefs";
    private static final String KEY_LAST_EXTERNAL_ID = "last_external_id_v1";

    private static final AtomicBoolean initialized = new AtomicBoolean(false);
    private static final AtomicBoolean observersAttached = new AtomicBoolean(false);
    private static final AtomicBoolean permissionPromptInFlight = new AtomicBoolean(false);
    private static final Handler mainHandler = new Handler(Looper.getMainLooper());

    // OneSignal stores observers weakly — keep strong static references for app lifetime.
    private static IPushSubscriptionObserver pushSubscriptionObserver;
    private static IPermissionObserver permissionObserver;

    private static WeakReference<Activity> currentActivityRef = new WeakReference<>(null);
    private static volatile Runnable stateChangeCallback;

    private FlickOneSignalManager() {}

    private static boolean isDebugBuild(Context context) {
        try {
            return (context.getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0;
        } catch (Throwable ignored) {
            return false;
        }
    }

    /**
     * A real, server-assigned OneSignal subscription ID is non-empty
     * and does NOT start with the "local-" placeholder prefix.
     */
    public static boolean isRegistered(String subscriptionId) {
        return subscriptionId != null && !subscriptionId.isEmpty() && !subscriptionId.startsWith("local-");
    }

    /** Initialize OneSignal once at app startup (called from FlickApplication.onCreate). */
    public static void initialize(Context context) {
        if (context == null) return;
        final Context appCtx = context.getApplicationContext();

        if (!initialized.compareAndSet(false, true)) {
            return;
        }

        try {
            if (isDebugBuild(appCtx)) {
                OneSignal.getDebug().setLogLevel(LogLevel.VERBOSE);
            } else {
                OneSignal.getDebug().setLogLevel(LogLevel.WARN);
            }

            OneSignal.initWithContext(appCtx, APP_ID);
            Log.i(TAG, "OneSignal SDK initialized natively.");
            attachGlobalObservers(appCtx);
        } catch (Throwable t) {
            initialized.set(false);
            Log.e(TAG, "OneSignal native initialization failed: " + t.getMessage(), t);
        }
    }

    private static void attachGlobalObservers(Context appCtx) {
        if (!observersAttached.compareAndSet(false, true)) {
            return;
        }

        pushSubscriptionObserver = new IPushSubscriptionObserver() {
            @Override
            public void onPushSubscriptionChange(PushSubscriptionChangedState state) {
                String currentId = null;
                try {
                    if (state != null && state.getCurrent() != null) {
                        currentId = state.getCurrent().getId();
                    }
                } catch (Throwable ignored) {}
                Log.i(TAG, "Push subscription updated; registered=" + isRegistered(currentId));
                notifyStateChanged();
            }
        };

        permissionObserver = permission -> {
            Log.i(TAG, "Notification permission changed: granted=" + permission);
            if (permission) {
                optIn();
            }
            notifyStateChanged();
        };

        try {
            OneSignal.getUser().getPushSubscription().addObserver(pushSubscriptionObserver);
        } catch (Throwable t) {
            Log.w(TAG, "Failed to attach push subscription observer: " + t.getMessage());
        }

        try {
            OneSignal.getNotifications().addPermissionObserver(permissionObserver);
        } catch (Throwable t) {
            Log.w(TAG, "Failed to attach permission observer: " + t.getMessage());
        }
    }

    /** Attach the active foreground Activity without launching intrusive system dialogs on cold start. */
    public static void attachActivity(Activity activity, Runnable onStateChanged) {
        if (activity == null) return;
        initialize(activity.getApplicationContext());
        currentActivityRef = new WeakReference<>(activity);
        stateChangeCallback = onStateChanged;
    }

    public static void detachActivity(Activity activity) {
        Activity current = currentActivityRef.get();
        if (current == activity) {
            currentActivityRef.clear();
            stateChangeCallback = null;
        }
    }

    /** Safe no-op/state refresh on resume — never re-prompts or pops up SDK verification dialogs. */
    public static void recheckRegistration(Activity activity) {
        if (activity == null) return;
        try {
            initialize(activity.getApplicationContext());
            notifyStateChanged();
        } catch (Throwable t) {
            Log.w(TAG, "recheckRegistration failed: " + t.getMessage());
        }
    }

    /** Request Android 13+ notification permission via OneSignal SDK 5.x Continue API (guarded against concurrent prompts). */
    public static void requestPermission(boolean fallbackToSettings) {
        if (!permissionPromptInFlight.compareAndSet(false, true)) {
            return;
        }
        try {
            if (OneSignal.getNotifications().getPermission()) {
                permissionPromptInFlight.set(false);
                optIn();
                notifyStateChanged();
                return;
            }

            OneSignal.getNotifications().requestPermission(
                fallbackToSettings,
                Continue.with(result -> {
                    permissionPromptInFlight.set(false);
                    if (result.isSuccess()) {
                        Boolean granted = result.getData();
                        if (Boolean.TRUE.equals(granted)) {
                            optIn();
                        }
                        Log.i(TAG, "Permission prompt completed: granted=" + granted);
                    } else {
                        Log.w(TAG, "Permission request threw", result.getThrowable());
                    }
                    notifyStateChanged();
                })
            );
        } catch (Throwable t) {
            permissionPromptInFlight.set(false);
            Log.w(TAG, "requestPermission failed: " + t.getMessage());
        }
    }

    /** Cancel only active OS notifications matching a conversation / group / sender id. */
    public static void dismissNotificationsForConversation(Context context, String conversationId) {
        if (context == null || conversationId == null || conversationId.trim().isEmpty()) return;
        final String target = conversationId.trim();
        dismissMatchingActiveNotifications(context, target, new String[] { "dm-" + target, "grp-" + target });
    }

    /** Cancel only active OS notifications matching a specific story id. */
    public static void dismissNotificationForStory(Context context, String storyId) {
        if (context == null || storyId == null || storyId.trim().isEmpty()) return;
        final String target = storyId.trim();
        dismissMatchingActiveNotifications(context, target, new String[] { "story-" + target });
    }

    /** Cancel only active OS notifications matching a specific event/dedupe id. */
    public static void dismissNotificationByEventId(Context context, String eventId) {
        if (context == null || eventId == null || eventId.trim().isEmpty()) return;
        final String target = eventId.trim();
        dismissMatchingActiveNotifications(context, target, new String[] { "evt-" + target });
    }

    private static void dismissMatchingActiveNotifications(
        Context context,
        String matchToken,
        String[] groupKeys
    ) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) return;
        try {
            NotificationManager nm = (NotificationManager) context.getApplicationContext()
                .getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm == null) return;
            StatusBarNotification[] active = nm.getActiveNotifications();
            if (active == null || active.length == 0) return;

            for (StatusBarNotification sbn : active) {
                if (sbn == null) continue;
                int id = sbn.getId();
                // Never cancel foreground call or music playback notifications here.
                if (id == FlickMusicForegroundService.MUSIC_NOTIF_ID) continue;

                String tag = sbn.getTag();
                String groupKey = sbn.getGroupKey();
                Notification n = sbn.getNotification();
                boolean matched = false;

                if (tag != null && tag.contains(matchToken)) {
                    matched = true;
                }
                if (!matched && groupKeys != null) {
                    String nGroup = n != null ? n.getGroup() : null;
                    for (String gk : groupKeys) {
                        if (gk == null || gk.isEmpty()) continue;
                        if ((nGroup != null && nGroup.equals(gk)) || (groupKey != null && groupKey.contains(gk))) {
                            matched = true;
                            break;
                        }
                    }
                }
                if (!matched && n != null && n.extras != null) {
                    Bundle ex = n.extras;
                    for (String key : ex.keySet()) {
                        Object val = ex.get(key);
                        if (val != null) {
                            String s = String.valueOf(val);
                            if (s.contains(matchToken)) {
                                matched = true;
                                break;
                            }
                        }
                    }
                }

                if (matched) {
                    if (tag != null) nm.cancel(tag, id);
                    else nm.cancel(id);
                }
            }
        } catch (Throwable t) {
            Log.w(TAG, "dismissMatchingActiveNotifications failed: " + t.getMessage());
        }
    }

    public static void login(String externalId) {
        if (externalId == null || externalId.trim().isEmpty()) return;
        String cleanId = externalId.trim();
        try {
            OneSignal.login(cleanId);
            OneSignal.getUser().getPushSubscription().optIn();
            notifyStateChanged();
        } catch (Throwable t) {
            Log.w(TAG, "OneSignal login failed: " + t.getMessage());
        }
    }

    /** Persist externalId natively so boot/WorkManager recovery can re-bind before WebView loads. */
    public static void login(Context context, String externalId) {
        if (externalId == null || externalId.trim().isEmpty()) return;
        String cleanId = externalId.trim();
        if (context != null) {
            try {
                context.getApplicationContext()
                    .getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
                    .edit()
                    .putString(KEY_LAST_EXTERNAL_ID, cleanId)
                    .apply();
            } catch (Throwable ignored) {}
            initialize(context.getApplicationContext());
        }
        login(cleanId);
    }

    public static void logout() {
        try {
            OneSignal.logout();
            notifyStateChanged();
        } catch (Throwable t) {
            Log.w(TAG, "OneSignal logout failed: " + t.getMessage());
        }
    }

    public static void logout(Context context) {
        if (context != null) {
            try {
                context.getApplicationContext()
                    .getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
                    .edit()
                    .remove(KEY_LAST_EXTERNAL_ID)
                    .apply();
            } catch (Throwable ignored) {}
        }
        logout();
    }

    public static String getSavedExternalId(Context context) {
        if (context == null) return "";
        try {
            String val = context.getApplicationContext()
                .getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
                .getString(KEY_LAST_EXTERNAL_ID, "");
            return val != null ? val.trim() : "";
        } catch (Throwable ignored) {
            return "";
        }
    }

    public static void optIn() {
        try {
            OneSignal.getUser().getPushSubscription().optIn();
        } catch (Throwable t) {
            Log.w(TAG, "OneSignal optIn failed: " + t.getMessage());
        }
    }

    public static void addTag(String key, String value) {
        if (key == null || key.isEmpty() || value == null) return;
        try {
            OneSignal.getUser().addTags(java.util.Collections.singletonMap(key, value));
        } catch (Throwable t) {
            Log.w(TAG, "OneSignal addTag failed: " + t.getMessage());
        }
    }

    /** Ensure OneSignal is initialized, user identity is bound, and push subscription is opted in after reboot/update/reconnect. */
    public static void ensureBootOptIn(Context context) {
        if (context == null) return;
        Context appCtx = context.getApplicationContext();
        initialize(appCtx);
        try {
            String currentExt = OneSignal.getUser().getExternalId();
            String savedExt = getSavedExternalId(appCtx);
            if ((currentExt == null || currentExt.trim().isEmpty()) && !savedExt.isEmpty()) {
                Log.i(TAG, "Re-binding saved OneSignal externalId during background recovery.");
                OneSignal.login(savedExt);
            }
        } catch (Throwable t) {
            Log.w(TAG, "ensureBootOptIn externalId check failed: " + t.getMessage());
        }
        optIn();
    }

    public static JSONObject getStatusJson() {
        JSONObject out = new JSONObject();
        try {
            boolean isInit = initialized.get();
            String subId = null;
            String token = null;
            boolean optedIn = false;
            boolean permGranted = false;
            boolean canReqPerm = false;
            String externalId = null;
            String onesignalId = null;

            if (isInit) {
                try {
                    subId = OneSignal.getUser().getPushSubscription().getId();
                    token = OneSignal.getUser().getPushSubscription().getToken();
                    optedIn = OneSignal.getUser().getPushSubscription().getOptedIn();
                } catch (Throwable ignored) {}
                try {
                    permGranted = OneSignal.getNotifications().getPermission();
                    canReqPerm = OneSignal.getNotifications().getCanRequestPermission();
                } catch (Throwable ignored) {}
                try {
                    externalId = OneSignal.getUser().getExternalId();
                    onesignalId = OneSignal.getUser().getOnesignalId();
                } catch (Throwable ignored) {}
            }

            out.put("available", true);
            out.put("initialized", isInit);
            out.put("subscriptionId", subId != null ? subId : "");
            out.put("hasToken", token != null && !token.isEmpty());
            out.put("isRegistered", isRegistered(subId));
            out.put("optedIn", optedIn);
            out.put("permissionGranted", permGranted);
            out.put("canRequestPermission", canReqPerm);
            out.put("externalId", externalId != null ? externalId : "");
            out.put("onesignalId", onesignalId != null ? onesignalId : "");
        } catch (Throwable ignored) {}
        return out;
    }

    private static void notifyStateChanged() {
        Runnable cb = stateChangeCallback;
        if (cb != null) {
            mainHandler.post(() -> {
                try {
                    cb.run();
                } catch (Throwable ignored) {}
            });
        }
    }
}
