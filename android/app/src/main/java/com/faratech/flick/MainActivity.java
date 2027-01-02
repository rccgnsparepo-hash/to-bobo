package com.faratech.flick;

import android.Manifest;
import android.app.PictureInPictureParams;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.content.res.Configuration;
import android.graphics.Color;
import android.os.Build;
import android.os.Bundle;
import android.os.PowerManager;
import android.provider.Settings;
import android.util.Rational;
import android.view.View;
import android.view.Window;
import android.webkit.CookieManager;
import android.webkit.JavascriptInterface;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebSettings;
import android.webkit.WebView;
import androidx.activity.OnBackPressedCallback;
import androidx.core.content.ContextCompat;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.BridgeWebViewClient;
import java.lang.reflect.Method;
import java.util.List;
import org.json.JSONObject;

public class MainActivity extends BridgeActivity {
    private static final String AUTH_PREFS = "flick_native_auth";
    private static final String DEVICE_PREFS = "flick_device_prefs";
    private static final String DEVICE_PREFS_KEY = "snapshot_v1";
    private static final String BG_PREFS = "flick_background_prefs";

    private FlickNetworkMonitor networkMonitor;
    private BroadcastReceiver syncSignalReceiver;
    private BroadcastReceiver callEventReceiver;
    private BroadcastReceiver incomingCallPopupReceiver;
    private BroadcastReceiver audioRoutesReceiver;
    private BroadcastReceiver callAnsweredElsewhereReceiver;
    private BroadcastReceiver musicControlReceiver;
    private volatile boolean callPipEligible = false;
    private volatile boolean callPipIsVideo = false;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        // Promote/verify any staged OTA web bundle or rollback unstable bundle BEFORE Bridge reads CAP_SERVER_PATH
        FlickOtaManager.prepareBootBundle(this);
        super.onCreate(savedInstanceState);

        // Ensure all notification channels exist immediately on startup
        FlickNotificationChannels.ensureAll(getApplicationContext());

        // Attach OneSignal observer & one-time verification dialog safely on startup
        FlickOneSignalManager.attachActivity(this, () ->
            dispatchJsEvent("window.dispatchEvent(new CustomEvent('flick:onesignal-status-changed'));")
        );

        // Ensure content never draws behind the Android status bar or navigation bar icons
        try {
            Window window = getWindow();
            if (window != null) {
                WindowCompat.setDecorFitsSystemWindows(window, true);
                window.setStatusBarColor(Color.parseColor("#0A0A0A"));
                window.setNavigationBarColor(Color.parseColor("#0A0A0A"));
            }

            View content = findViewById(android.R.id.content);
            if (content != null) {
                content.setBackgroundColor(Color.parseColor("#0A0A0A"));
                ViewCompat.setOnApplyWindowInsetsListener(content, (v, windowInsets) -> {
                    Insets sysBars = windowInsets.getInsets(
                        WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout()
                    );
                    Insets ime = windowInsets.getInsets(WindowInsetsCompat.Type.ime());
                    int bottomPad = ime.bottom > 0 ? 0 : sysBars.bottom;
                    v.setPadding(sysBars.left, sysBars.top, sysBars.right, bottomPad);
                    return windowInsets;
                });
                ViewCompat.requestApplyInsets(content);
            }
        } catch (Throwable ignored) {}

        try {
            if (this.bridge != null && this.bridge.getWebView() != null) {
                final WebView webView = this.bridge.getWebView();
                webView.setBackgroundColor(Color.parseColor("#0A0A0A"));

                WebSettings settings = webView.getSettings();
                settings.setDomStorageEnabled(true);
                settings.setDatabaseEnabled(true);
                settings.setMediaPlaybackRequiresUserGesture(false);
                settings.setCacheMode(WebSettings.LOAD_DEFAULT);

                CookieManager cookieManager = CookieManager.getInstance();
                cookieManager.setAcceptCookie(true);
                cookieManager.setAcceptThirdPartyCookies(webView, true);

                webView.addJavascriptInterface(new FlickAndroidBridge(), "FlickAndroid");

                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    webView.setWebViewClient(new BridgeWebViewClient(this.bridge) {
                        @Override
                        public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
                            try {
                                view.post(() -> {
                                    try {
                                        recreate();
                                    } catch (Throwable ignored) {}
                                });
                            } catch (Throwable ignored) {}
                            return true;
                        }
                    });
                }
            }
        } catch (Throwable ignored) {}

        // Apply saved background config safely on legitimate user launch
        applyBackgroundConfigFromPrefs();

        // Battery-friendly ConnectivityManager.NetworkCallback (no polling)
        networkMonitor = new FlickNetworkMonitor(this, connected -> {
            dispatchJsEvent(
                "window.dispatchEvent(new CustomEvent('flick:connectivity-restored',{detail:{connected:" +
                (connected ? "true" : "false") + "}}));"
            );
        });
        networkMonitor.register();

        // Listen for internal WorkManager sync hints when WebView is alive in memory
        syncSignalReceiver = new BroadcastReceiver() {
            @Override
            public void onReceive(Context context, Intent intent) {
                dispatchJsEvent("window.dispatchEvent(new CustomEvent('flick:native-sync-request',{detail:{source:'workmanager'}}));");
            }
        };
        try {
            IntentFilter filter = new IntentFilter(FlickSyncWorker.ACTION_SYNC_SIGNAL);
            ContextCompat.registerReceiver(this, syncSignalReceiver, filter, ContextCompat.RECEIVER_NOT_EXPORTED);
        } catch (Throwable ignored) {}

        // Listen for native Answer / Decline / End actions from IncomingCallActivity or notification buttons
        callEventReceiver = new BroadcastReceiver() {
            @Override
            public void onReceive(Context context, Intent intent) {
                dispatchJsEvent("window.dispatchEvent(new CustomEvent('flick:native-call-action'));");
            }
        };
        try {
            IntentFilter callFilter = new IntentFilter(FlickCallManager.ACTION_NATIVE_CALL_EVENT);
            ContextCompat.registerReceiver(this, callEventReceiver, callFilter, ContextCompat.RECEIVER_NOT_EXPORTED);
        } catch (Throwable ignored) {}

        // Listen for incoming call pushes so the in-app drop-down pops up instantly anywhere in Flick
        incomingCallPopupReceiver = new BroadcastReceiver() {
            @Override
            public void onReceive(Context context, Intent intent) {
                try {
                    JSONObject detail = new JSONObject();
                    detail.put("callId", intent.getStringExtra("call_id"));
                    detail.put("callType", intent.getStringExtra("call_type"));
                    detail.put("callerId", intent.getStringExtra("caller_id"));
                    detail.put("callerName", intent.getStringExtra("caller_name"));
                    detail.put("callerHandle", intent.getStringExtra("caller_handle"));
                    detail.put("callerAvatar", intent.getStringExtra("caller_avatar_url"));
                    detail.put("status", "ringing");
                    detail.put("createdAt", intent.getLongExtra("created_at", System.currentTimeMillis()));
                    String json = detail.toString();
                    dispatchJsEvent(
                        "window.dispatchEvent(new CustomEvent('flick:incoming-call-signal',{detail:" + json + "}));"
                    );
                } catch (Throwable ignored) {}
            }
        };
        try {
            IntentFilter popupFilter = new IntentFilter(FlickCallManager.ACTION_INCOMING_CALL_POPUP);
            ContextCompat.registerReceiver(this, incomingCallPopupReceiver, popupFilter, ContextCompat.RECEIVER_NOT_EXPORTED);
        } catch (Throwable ignored) {}

        // Live Bluetooth / wired headset plug detection during active calls
        audioRoutesReceiver = new BroadcastReceiver() {
            @Override
            public void onReceive(Context context, Intent intent) {
                dispatchJsEvent("window.dispatchEvent(new CustomEvent('flick:audio-routes-changed'));");
            }
        };
        try {
            IntentFilter routeFilter = new IntentFilter(FlickCallManager.ACTION_AUDIO_ROUTES_CHANGED);
            ContextCompat.registerReceiver(this, audioRoutesReceiver, routeFilter, ContextCompat.RECEIVER_NOT_EXPORTED);
        } catch (Throwable ignored) {}

        // Dismiss incoming call overlay immediately if answered on another device
        callAnsweredElsewhereReceiver = new BroadcastReceiver() {
            @Override
            public void onReceive(Context context, Intent intent) {
                try {
                    String cid = intent.getStringExtra("call_id");
                    JSONObject detail = new JSONObject();
                    detail.put("callId", cid != null ? cid : "");
                    dispatchJsEvent(
                        "window.dispatchEvent(new CustomEvent('flick:call-answered-elsewhere',{detail:" + detail.toString() + "}));"
                    );
                } catch (Throwable ignored) {}
            }
        };
        try {
            IntentFilter ansFilter = new IntentFilter(FlickCallManager.ACTION_CALL_ANSWERED_ELSEWHERE);
            ContextCompat.registerReceiver(this, callAnsweredElsewhereReceiver, ansFilter, ContextCompat.RECEIVER_NOT_EXPORTED);
        } catch (Throwable ignored) {}

        // Lock-screen & notification transport controls from FlickMusicForegroundService
        musicControlReceiver = new BroadcastReceiver() {
            @Override
            public void onReceive(Context context, Intent intent) {
                try {
                    String action = intent.getStringExtra("action");
                    if (action == null || action.isEmpty()) return;
                    JSONObject detail = new JSONObject();
                    detail.put("action", action);
                    if (intent.hasExtra("seek_sec")) {
                        detail.put("seekSec", intent.getDoubleExtra("seek_sec", 0.0));
                    }
                    dispatchJsEvent(
                        "window.dispatchEvent(new CustomEvent('flick:native-music-action',{detail:" + detail.toString() + "}));"
                    );
                } catch (Throwable ignored) {}
            }
        };
        try {
            IntentFilter musicFilter = new IntentFilter(FlickMusicForegroundService.ACTION_MUSIC_CONTROL);
            ContextCompat.registerReceiver(this, musicControlReceiver, musicFilter, ContextCompat.RECEIVER_NOT_EXPORTED);
        } catch (Throwable ignored) {}

        // Keep Flick warm in RAM when pressing Back at the root screen instead of closing & reloading
        try {
            getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
                @Override
                public void handleOnBackPressed() {
                    try {
                        WebView wv = bridge != null ? bridge.getWebView() : null;
                        if (wv != null && wv.canGoBack()) {
                            wv.goBack();
                            return;
                        }
                    } catch (Throwable ignored) {}
                    moveTaskToBack(true);
                }
            });
        } catch (Throwable ignored) {}
    }

    private void dispatchJsEvent(String script) {
        try {
            if (this.bridge != null && this.bridge.getWebView() != null) {
                final WebView wv = this.bridge.getWebView();
                wv.post(() -> {
                    try {
                        wv.evaluateJavascript(script, null);
                    } catch (Throwable ignored) {}
                });
            }
        } catch (Throwable ignored) {}
    }

    private boolean hasNotificationPermission() {
        if (Build.VERSION.SDK_INT >= 33) {
            return ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS)
                == PackageManager.PERMISSION_GRANTED;
        }
        return true;
    }

    private boolean isIgnoringBatteryOptimizations() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            try {
                PowerManager pm = (PowerManager) getSystemService(Context.POWER_SERVICE);
                return pm != null && pm.isIgnoringBatteryOptimizations(getPackageName());
            } catch (Throwable ignored) {}
        }
        return true;
    }

    private void applyBackgroundConfigFromPrefs() {
        try {
            SharedPreferences prefs = getApplicationContext().getSharedPreferences(BG_PREFS, Context.MODE_PRIVATE);
            boolean loggedIn = prefs.getBoolean("userLoggedIn", false);
            boolean syncEnabled = prefs.getBoolean("backgroundSyncEnabled", true);
            boolean ongoingStatus = prefs.getBoolean("ongoingStatusEnabled", false);
            boolean dataSaving = prefs.getBoolean("dataSavingMode", false);

            if (!loggedIn) {
                FlickSyncWorker.cancelAll(getApplicationContext());
                FaratechServices.stopSafely(getApplicationContext());
                return;
            }

            if (syncEnabled) {
                FlickSyncWorker.schedulePeriodicSync(getApplicationContext(), dataSaving);
            } else {
                FlickSyncWorker.cancelAll(getApplicationContext());
            }

            if (ongoingStatus && syncEnabled && hasNotificationPermission()) {
                FaratechServices.startSafely(getApplicationContext());
            } else {
                FaratechServices.stopSafely(getApplicationContext());
            }
        } catch (Throwable ignored) {}
    }

    @Override
    public void onPause() {
        FlickCallManager.setAppForeground(false);
        super.onPause();
        try {
            CookieManager.getInstance().flush();
            dispatchJsEvent("window.dispatchEvent(new Event('flick:system-pause'));");
        } catch (Throwable ignored) {}
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        try {
            if (intent != null && intent.hasExtra("flick_music_deep_link")) {
                String url = intent.getStringExtra("flick_music_deep_link");
                if (url != null && !url.isEmpty()) {
                    JSONObject detail = new JSONObject();
                    detail.put("url", url);
                    dispatchJsEvent(
                        "window.dispatchEvent(new CustomEvent('flick:open-deep-link',{detail:" + detail.toString() + "}));"
                    );
                }
            }
        } catch (Throwable ignored) {}
    }

    @Override
    public void onStop() {
        FlickCallManager.setAppForeground(false);
        super.onStop();
        try {
            CookieManager.getInstance().flush();
        } catch (Throwable ignored) {}
    }

    @Override
    public void onResume() {
        super.onResume();
        FlickCallManager.setAppForeground(true);
        FlickOneSignalManager.recheckRegistration(this);
        try {
            SharedPreferences prefs = getApplicationContext().getSharedPreferences(BG_PREFS, Context.MODE_PRIVATE);
            if (prefs.getBoolean("userLoggedIn", false) && prefs.getBoolean("backgroundSyncEnabled", true)) {
                boolean dataSaving = prefs.getBoolean("dataSavingMode", false);
                FlickSyncWorker.schedulePeriodicSync(getApplicationContext(), dataSaving);
                if (FlickNetworkMonitor.isValidated(getApplicationContext())) {
                    FlickOneSignalManager.ensureBootOptIn(getApplicationContext());
                }
            }
        } catch (Throwable ignored) {}
        dispatchJsEvent("window.dispatchEvent(new Event('flick:system-resume'));");
    }

    private boolean isPipFeatureAvailable() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return false;
        try {
            return getPackageManager().hasSystemFeature(PackageManager.FEATURE_PICTURE_IN_PICTURE);
        } catch (Throwable ignored) {
            return false;
        }
    }

    private void updateAutoPipParams() {
        if (Build.VERSION.SDK_INT < 31 || !isPipFeatureAvailable()) return;
        try {
            PictureInPictureParams.Builder builder = new PictureInPictureParams.Builder()
                .setAspectRatio(new Rational(9, 16))
                .setAutoEnterEnabled(callPipEligible && callPipIsVideo);
            setPictureInPictureParams(builder.build());
        } catch (Throwable ignored) {}
    }

    private boolean enterPipIfPossible() {
        if (!isPipFeatureAvailable()) return false;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            try {
                PictureInPictureParams.Builder builder = new PictureInPictureParams.Builder()
                    .setAspectRatio(new Rational(9, 16));
                if (Build.VERSION.SDK_INT >= 31) {
                    builder.setAutoEnterEnabled(callPipEligible && callPipIsVideo);
                }
                return enterPictureInPictureMode(builder.build());
            } catch (Throwable ignored) {
                return false;
            }
        }
        return false;
    }

    @Override
    protected void onUserLeaveHint() {
        super.onUserLeaveHint();
        if (callPipEligible && callPipIsVideo && Build.VERSION.SDK_INT < 31) {
            enterPipIfPossible();
        }
    }

    @Override
    public void onPictureInPictureModeChanged(boolean isInPictureInPictureMode, Configuration newConfig) {
        super.onPictureInPictureModeChanged(isInPictureInPictureMode, newConfig);
        try {
            View content = findViewById(android.R.id.content);
            if (content != null) {
                if (isInPictureInPictureMode) {
                    content.setPadding(0, 0, 0, 0);
                } else {
                    ViewCompat.requestApplyInsets(content);
                }
            }
        } catch (Throwable ignored) {}
        dispatchJsEvent(
            "window.dispatchEvent(new CustomEvent('flick:android-pip-changed',{detail:{inPip:" +
            (isInPictureInPictureMode ? "true" : "false") + "}}));"
        );
    }

    @Override
    public void onDestroy() {
        FlickOneSignalManager.detachActivity(this);
        if (networkMonitor != null) {
            networkMonitor.unregister();
        }
        if (syncSignalReceiver != null) {
            try {
                unregisterReceiver(syncSignalReceiver);
            } catch (Throwable ignored) {}
        }
        if (callEventReceiver != null) {
            try {
                unregisterReceiver(callEventReceiver);
            } catch (Throwable ignored) {}
        }
        if (incomingCallPopupReceiver != null) {
            try {
                unregisterReceiver(incomingCallPopupReceiver);
            } catch (Throwable ignored) {}
        }
        if (audioRoutesReceiver != null) {
            try {
                unregisterReceiver(audioRoutesReceiver);
            } catch (Throwable ignored) {}
        }
        if (callAnsweredElsewhereReceiver != null) {
            try {
                unregisterReceiver(callAnsweredElsewhereReceiver);
            } catch (Throwable ignored) {}
        }
        if (musicControlReceiver != null) {
            try {
                unregisterReceiver(musicControlReceiver);
            } catch (Throwable ignored) {}
        }
        super.onDestroy();
    }

    public class FlickAndroidBridge {
        @JavascriptInterface
        public boolean isNativeApk() {
            return true;
        }

        @JavascriptInterface
        public void saveAuthItem(String key, String value) {
            if (key == null) return;
            try {
                SharedPreferences prefs = getApplicationContext().getSharedPreferences(AUTH_PREFS, Context.MODE_PRIVATE);
                prefs.edit().putString(key, value).apply();
            } catch (Throwable ignored) {}
        }

        @JavascriptInterface
        public String getAuthItem(String key) {
            if (key == null) return null;
            try {
                SharedPreferences prefs = getApplicationContext().getSharedPreferences(AUTH_PREFS, Context.MODE_PRIVATE);
                return prefs.getString(key, null);
            } catch (Throwable ignored) {
                return null;
            }
        }

        @JavascriptInterface
        public void removeAuthItem(String key) {
            if (key == null) return;
            try {
                SharedPreferences prefs = getApplicationContext().getSharedPreferences(AUTH_PREFS, Context.MODE_PRIVATE);
                prefs.edit().remove(key).apply();
            } catch (Throwable ignored) {}
        }

        @JavascriptInterface
        public void saveDevicePrefs(String json) {
            if (json == null) return;
            try {
                SharedPreferences prefs = getApplicationContext().getSharedPreferences(DEVICE_PREFS, Context.MODE_PRIVATE);
                prefs.edit().putString(DEVICE_PREFS_KEY, json).apply();
            } catch (Throwable ignored) {}
        }

        @JavascriptInterface
        public String getDevicePrefs() {
            try {
                SharedPreferences prefs = getApplicationContext().getSharedPreferences(DEVICE_PREFS, Context.MODE_PRIVATE);
                return prefs.getString(DEVICE_PREFS_KEY, null);
            } catch (Throwable ignored) {
                return null;
            }
        }

        @JavascriptInterface
        public void setBackgroundConfig(String json) {
            if (json == null) return;
            try {
                JSONObject obj = new JSONObject(json);
                SharedPreferences prefs = getApplicationContext().getSharedPreferences(BG_PREFS, Context.MODE_PRIVATE);
                SharedPreferences.Editor ed = prefs.edit();
                if (obj.has("userLoggedIn")) ed.putBoolean("userLoggedIn", obj.optBoolean("userLoggedIn", false));
                if (obj.has("backgroundSyncEnabled")) ed.putBoolean("backgroundSyncEnabled", obj.optBoolean("backgroundSyncEnabled", true));
                if (obj.has("ongoingStatusEnabled")) ed.putBoolean("ongoingStatusEnabled", obj.optBoolean("ongoingStatusEnabled", false));
                if (obj.has("dataSavingMode")) ed.putBoolean("dataSavingMode", obj.optBoolean("dataSavingMode", false));
                if (obj.has("backgroundUploads")) ed.putBoolean("backgroundUploads", obj.optBoolean("backgroundUploads", true));
                ed.apply();

                runOnUiThread(() -> applyBackgroundConfigFromPrefs());
            } catch (Throwable ignored) {}
        }

        @JavascriptInterface
        public String getBackgroundStatus() {
            try {
                SharedPreferences prefs = getApplicationContext().getSharedPreferences(BG_PREFS, Context.MODE_PRIVATE);
                JSONObject out = new JSONObject();
                out.put("serviceRunning", FaratechServices.isServiceRunning());
                out.put("notificationPermissionGranted", hasNotificationPermission());
                out.put("ignoringBatteryOptimizations", isIgnoringBatteryOptimizations());
                out.put("networkConnected", FlickNetworkMonitor.isConnected(getApplicationContext()));
                out.put("backgroundSyncEnabled", prefs.getBoolean("backgroundSyncEnabled", true));
                out.put("ongoingStatusEnabled", prefs.getBoolean("ongoingStatusEnabled", false));
                out.put("dataSavingMode", prefs.getBoolean("dataSavingMode", false));
                out.put("lastSyncAttemptMs", prefs.getLong("lastSyncAttemptMs", 0L));
                out.put("lastSyncReason", prefs.getString("lastSyncReason", ""));
                out.put("networkValidated", FlickNetworkMonitor.isValidated(getApplicationContext()));
                out.put("androidSdk", Build.VERSION.SDK_INT);
                out.put("hasFirebase", hasFirebase());
                try {
                    if (Build.VERSION.SDK_INT >= 36) {
                        android.app.NotificationManager nm =
                            (android.app.NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
                        out.put("canPostPromotedNotifications", nm != null && nm.canPostPromotedNotifications());
                    } else {
                        out.put("canPostPromotedNotifications", false);
                    }
                    out.put("canUseFullScreenIntent", FlickCallManager.canUseFullScreenIntent(getApplicationContext()));
                } catch (Throwable ignored) {}
                try {
                    JSONObject os = FlickOneSignalManager.getStatusJson();
                    out.put("oneSignalInitialized", os.optBoolean("initialized", false));
                    out.put("oneSignalRegistered", os.optBoolean("isRegistered", false));
                    out.put("oneSignalSubscriptionId", os.optString("subscriptionId", ""));
                    out.put("oneSignalOptedIn", os.optBoolean("optedIn", false));
                    out.put("oneSignalPermissionGranted", os.optBoolean("permissionGranted", false));
                    out.put("oneSignalExternalId", os.optString("externalId", ""));
                    out.put("oneSignalLinked", !os.optString("externalId", "").isEmpty() || !FlickOneSignalManager.getSavedExternalId(getApplicationContext()).isEmpty());
                } catch (Throwable ignored) {}
                return out.toString();
            } catch (Throwable ignored) {
                return "{}";
            }
        }

        @JavascriptInterface
        public String getOneSignalStatus() {
            try {
                return FlickOneSignalManager.getStatusJson().toString();
            } catch (Throwable ignored) {
                return "{\"available\":false}";
            }
        }

        @JavascriptInterface
        public void loginOneSignal(String externalId) {
            FlickOneSignalManager.login(getApplicationContext(), externalId);
        }

        @JavascriptInterface
        public void logoutOneSignal() {
            FlickOneSignalManager.logout(getApplicationContext());
        }

        @JavascriptInterface
        public void optInOneSignal() {
            FlickOneSignalManager.optIn();
        }

        @JavascriptInterface
        public void addOneSignalTag(String key, String value) {
            FlickOneSignalManager.addTag(key, value);
        }

        @JavascriptInterface
        public void requestOneSignalPermission() {
            runOnUiThread(() -> FlickOneSignalManager.requestPermission(false));
        }

        @JavascriptInterface
        public void dismissNotificationsForConversation(String conversationId) {
            FlickOneSignalManager.dismissNotificationsForConversation(getApplicationContext(), conversationId);
        }

        @JavascriptInterface
        public void dismissNotificationForStory(String storyId) {
            FlickOneSignalManager.dismissNotificationForStory(getApplicationContext(), storyId);
        }

        @JavascriptInterface
        public void dismissNotificationByEventId(String eventId) {
            FlickOneSignalManager.dismissNotificationByEventId(getApplicationContext(), eventId);
        }

        @JavascriptInterface
        public void triggerBackgroundSync(String reason) {
            try {
                SharedPreferences prefs = getApplicationContext().getSharedPreferences(BG_PREFS, Context.MODE_PRIVATE);
                boolean dataSaving = prefs.getBoolean("dataSavingMode", false);
                FlickSyncWorker.enqueueImmediateSync(getApplicationContext(), reason != null ? reason : "manual", dataSaving);
            } catch (Throwable ignored) {}
        }

        @JavascriptInterface
        public void onUserLoggedOut() {
            try {
                SharedPreferences prefs = getApplicationContext().getSharedPreferences(BG_PREFS, Context.MODE_PRIVATE);
                prefs.edit().putBoolean("userLoggedIn", false).putBoolean("ongoingStatusEnabled", false).apply();
                FlickMessageActionReceiver.clearAuthBridge(getApplicationContext());
                FlickSyncWorker.cancelAll(getApplicationContext());
                runOnUiThread(() -> FaratechServices.stopSafely(getApplicationContext()));
            } catch (Throwable ignored) {}
        }

        @JavascriptInterface
        public void syncAuthBridge(String supabaseUrl, String anonKey, String accessToken, String userId) {
            FlickMessageActionReceiver.saveAuthBridge(getApplicationContext(), supabaseUrl, anonKey, accessToken, userId);
        }

        @JavascriptInterface
        public void clearAuthBridge() {
            FlickMessageActionReceiver.clearAuthBridge(getApplicationContext());
        }

        @JavascriptInterface
        public void openBatteryOptimizationSettings() {
            runOnUiThread(() -> {
                try {
                    Intent intent = new Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS);
                    intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    startActivity(intent);
                } catch (Throwable ignored) {
                    try {
                        Intent fallback = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS);
                        fallback.setData(android.net.Uri.parse("package:" + getPackageName()));
                        fallback.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                        startActivity(fallback);
                    } catch (Throwable ignoredInner) {}
                }
            });
        }

        @JavascriptInterface
        public void openNotificationSettings() {
            runOnUiThread(() -> {
                try {
                    Intent intent;
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                        intent = new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS);
                        intent.putExtra(Settings.EXTRA_APP_PACKAGE, getPackageName());
                    } else {
                        intent = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS);
                        intent.setData(android.net.Uri.parse("package:" + getPackageName()));
                    }
                    intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    startActivity(intent);
                } catch (Throwable ignored) {}
            });
        }

        @JavascriptInterface
        public void openLiveUpdateSettings() {
            runOnUiThread(() -> {
                try {
                    if (Build.VERSION.SDK_INT >= 36) {
                        android.app.NotificationManager nm =
                            (android.app.NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
                        if (nm != null && !nm.canPostPromotedNotifications()) {
                            Intent promoIntent = new Intent(Settings.ACTION_APP_NOTIFICATION_PROMOTION_SETTINGS)
                                .putExtra(Settings.EXTRA_APP_PACKAGE, getPackageName())
                                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                            if (promoIntent.resolveActivity(getPackageManager()) != null) {
                                startActivity(promoIntent);
                                return;
                            }
                        }
                    }
                    openNotificationSettings();
                } catch (Throwable ignored) {
                    openNotificationSettings();
                }
            });
        }

        @JavascriptInterface
        public boolean canUseFullScreenIntent() {
            return FlickCallManager.canUseFullScreenIntent(getApplicationContext());
        }

        @JavascriptInterface
        public void openFullScreenIntentSettings() {
            runOnUiThread(() -> {
                try {
                    if (Build.VERSION.SDK_INT >= 34) {
                        Intent intent = new Intent(Settings.ACTION_MANAGE_APP_USE_FULL_SCREEN_INTENT);
                        intent.setData(android.net.Uri.parse("package:" + getPackageName()));
                        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                        if (intent.resolveActivity(getPackageManager()) != null) {
                            startActivity(intent);
                            return;
                        }
                    }
                    openNotificationSettings();
                } catch (Throwable ignored) {
                    openNotificationSettings();
                }
            });
        }

        @JavascriptInterface
        public String consumePendingCallAction() {
            return FlickCallManager.consumePendingCallAction(getApplicationContext());
        }

        @JavascriptInterface
        public void dismissIncomingCall(String callId) {
            FlickCallManager.dismissIncomingCall(getApplicationContext(), callId, true);
        }

        @JavascriptInterface
        public void silenceIncomingRinger(String callId) {
            FlickCallManager.silenceRinger(getApplicationContext(), callId);
        }

        @JavascriptInterface
        public void saveCallPrefs(String json) {
            FlickCallManager.saveCallPrefs(getApplicationContext(), json);
        }

        @JavascriptInterface
        public String getCallPrefs() {
            return FlickCallManager.getCallPrefsJson(getApplicationContext());
        }

        @JavascriptInterface
        public String getCallPermissionsStatus() {
            return FlickCallManager.getCallPermissionsStatusJson(getApplicationContext());
        }

        @JavascriptInterface
        public boolean isAppInForeground() {
            return FlickCallManager.isAppForeground();
        }

        @JavascriptInterface
        public void openAppDetailsSettings() {
            runOnUiThread(() -> {
                try {
                    Intent intent = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS);
                    intent.setData(android.net.Uri.parse("package:" + getPackageName()));
                    intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    startActivity(intent);
                } catch (Throwable ignored) {}
            });
        }

        @JavascriptInterface
        public void openBluetoothSettings() {
            runOnUiThread(() -> {
                try {
                    Intent intent = new Intent(Settings.ACTION_BLUETOOTH_SETTINGS);
                    intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    startActivity(intent);
                } catch (Throwable ignored) {
                    openAppDetailsSettings();
                }
            });
        }

        @JavascriptInterface
        public void startActiveCallService(String callerName, String callType, String callId, String callerId) {
            startActiveCallService(callerName, callType, callId, callerId, 0L);
        }

        @JavascriptInterface
        public void startActiveCallService(
            String callerName,
            String callType,
            String callId,
            String callerId,
            long connectedAtMs
        ) {
            runOnUiThread(() ->
                FlickCallForegroundService.startSafely(
                    getApplicationContext(),
                    callerName,
                    callType,
                    callId,
                    callerId,
                    connectedAtMs
                )
            );
        }

        @JavascriptInterface
        public void updateActiveCallService(String callerName, String callType, long connectedAtMs) {
            runOnUiThread(() ->
                FlickCallForegroundService.updateNotification(
                    getApplicationContext(),
                    callerName,
                    callType,
                    connectedAtMs
                )
            );
        }

        @JavascriptInterface
        public void stopActiveCallService() {
            callPipEligible = false;
            callPipIsVideo = false;
            runOnUiThread(() -> {
                updateAutoPipParams();
                FlickCallForegroundService.stopSafely(getApplicationContext());
            });
        }

        @JavascriptInterface
        public void setCallPipEligible(boolean eligible, boolean isVideo) {
            callPipEligible = eligible;
            callPipIsVideo = isVideo;
            runOnUiThread(() -> updateAutoPipParams());
        }

        @JavascriptInterface
        public boolean enterCallPipMode() {
            if (!isPipFeatureAvailable()) return false;
            runOnUiThread(() -> enterPipIfPossible());
            return true;
        }

        @JavascriptInterface
        public boolean isPipSupported() {
            return isPipFeatureAvailable();
        }

        @JavascriptInterface
        public boolean setCallAudioRoute(String route) {
            return FlickCallForegroundService.setAudioRoute(getApplicationContext(), route);
        }

        @JavascriptInterface
        public String getAvailableAudioRoutes() {
            return FlickCallForegroundService.getAvailableAudioRoutesJson(getApplicationContext());
        }

        @JavascriptInterface
        public void startFaratechServices() {
            runOnUiThread(() -> applyBackgroundConfigFromPrefs());
        }

        @JavascriptInterface
        public boolean isFaratechServiceRunning() {
            return FaratechServices.isServiceRunning();
        }

        @JavascriptInterface
        public boolean hasFirebase() {
            try {
                Class<?> firebaseAppClass = Class.forName("com.google.firebase.FirebaseApp");
                Method getApps = firebaseAppClass.getMethod("getApps", android.content.Context.class);
                Object result = getApps.invoke(null, getApplicationContext());
                if (result instanceof List<?>) {
                    return !((List<?>) result).isEmpty();
                }
            } catch (Throwable ignored) {
                return false;
            }
            return false;
        }

        @JavascriptInterface
        public int getStatusBarHeightDp() {
            try {
                int resourceId = getResources().getIdentifier("status_bar_height", "dimen", "android");
                if (resourceId > 0) {
                    int px = getResources().getDimensionPixelSize(resourceId);
                    float density = getResources().getDisplayMetrics().density;
                    return density > 0 ? Math.round(px / density) : 0;
                }
            } catch (Throwable ignored) {}
            return 0;
        }

        @JavascriptInterface
        public String getAppUpdateNativeInfo() {
            try {
                return FlickOtaManager.getNativeInfoJson(getApplicationContext()).toString();
            } catch (Throwable ignored) {
                return "{\"available\":false}";
            }
        }

        @JavascriptInterface
        public void confirmOtaBundleHealthy() {
            FlickOtaManager.confirmHealthy(getApplicationContext());
        }

        @JavascriptInterface
        public void downloadAndStageOta(String url, String sha256, String buildId, String version) {
            FlickOtaManager.downloadAndStageOta(
                getApplicationContext(),
                url,
                sha256,
                buildId,
                version,
                payload -> dispatchJsEvent(
                    "window.dispatchEvent(new CustomEvent('flick:ota-progress',{detail:" + payload.toString() + "}));"
                )
            );
        }

        @JavascriptInterface
        public boolean applyStagedOta() {
            runOnUiThread(() -> FlickOtaManager.applyStagedOtaNow(bridge, getApplicationContext()));
            return true;
        }

        @JavascriptInterface
        public boolean resetOtaToBundled() {
            runOnUiThread(() -> FlickOtaManager.resetToBundledAssets(bridge, getApplicationContext()));
            return true;
        }

        @JavascriptInterface
        public void downloadAndInstallApk(String url, String sha256, String versionName) {
            FlickOtaManager.downloadAndInstallApk(
                getApplicationContext(),
                url,
                sha256,
                versionName,
                payload -> dispatchJsEvent(
                    "window.dispatchEvent(new CustomEvent('flick:apk-download-progress',{detail:" + payload.toString() + "}));"
                )
            );
        }

        @JavascriptInterface
        public void openInstallUnknownAppsSettings() {
            runOnUiThread(() -> FlickOtaManager.openInstallUnknownAppsSettings(getApplicationContext()));
        }

        @JavascriptInterface
        public void syncMusicPlayback(String json) {
            FlickMusicForegroundService.syncSafely(getApplicationContext(), json);
        }

        @JavascriptInterface
        public void stopMusicPlayback() {
            FlickMusicForegroundService.stopSafely(getApplicationContext());
        }
    }
}
