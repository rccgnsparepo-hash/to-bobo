package com.faratech.faraflick;

import android.Manifest;
import android.content.Context;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.os.Build;
import android.os.Bundle;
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

public class MainActivity extends BridgeActivity {
    private static final String AUTH_PREFS = "flick_native_auth";
    private static final String DEVICE_PREFS = "flick_device_prefs";
    private static final String DEVICE_PREFS_KEY = "snapshot_v1";

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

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
                    // adjustResize already shrinks the window above the soft keyboard.
                    // Never add ime.bottom padding here or it creates a tall black gap under the composer.
                    int bottomPad = ime.bottom > 0 ? 0 : sysBars.bottom;
                    v.setPadding(sysBars.left, sysBars.top, sysBars.right, bottomPad);
                    return windowInsets;
                });
                ViewCompat.requestApplyInsets(content);
            }
        } catch (Throwable ignored) {
            // Never crash startup on OEM inset quirks
        }

        try {
            if (this.bridge != null && this.bridge.getWebView() != null) {
                final WebView webView = this.bridge.getWebView();
                webView.setBackgroundColor(Color.parseColor("#0A0A0A"));

                // Configure persistent local app storage & smooth native media playback
                WebSettings settings = webView.getSettings();
                settings.setDomStorageEnabled(true);
                settings.setDatabaseEnabled(true);
                settings.setMediaPlaybackRequiresUserGesture(false);
                settings.setCacheMode(WebSettings.LOAD_DEFAULT);

                CookieManager cookieManager = CookieManager.getInstance();
                cookieManager.setAcceptCookie(true);
                cookieManager.setAcceptThirdPartyCookies(webView, true);

                webView.addJavascriptInterface(new FlickAndroidBridge(), "FlickAndroid");

                // Gracefully recover if Android kills the WebView renderer in low memory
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
        } catch (Throwable ignored) {
            // Never crash startup if WebView bridge is not ready yet
        }

        // Start Faratech Services quietly in the background to keep native push connected
        startFaratechServicesIfPermitted();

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

    private void startFaratechServicesIfPermitted() {
        try {
            if (Build.VERSION.SDK_INT >= 33) {
                int granted = ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS);
                if (granted != PackageManager.PERMISSION_GRANTED) {
                    return;
                }
            }
            FaratechServices.startSafely(getApplicationContext());
        } catch (Throwable ignored) {}
    }

    @Override
    public void onPause() {
        super.onPause();
        try {
            CookieManager.getInstance().flush();
            if (this.bridge != null && this.bridge.getWebView() != null) {
                this.bridge.getWebView().evaluateJavascript(
                    "window.dispatchEvent(new Event('flick:system-pause'));",
                    null
                );
            }
        } catch (Throwable ignored) {}
    }

    @Override
    public void onStop() {
        super.onStop();
        try {
            CookieManager.getInstance().flush();
        } catch (Throwable ignored) {}
    }

    @Override
    public void onResume() {
        super.onResume();
        try {
            if (this.bridge != null && this.bridge.getWebView() != null) {
                this.bridge.getWebView().post(() -> {
                    try {
                        this.bridge.getWebView().evaluateJavascript(
                            "window.dispatchEvent(new Event('flick:system-resume'));",
                            null
                        );
                    } catch (Throwable ignored) {}
                });
            }
        } catch (Throwable ignored) {}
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
        public void startFaratechServices() {
            startFaratechServicesIfPermitted();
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
    }
}
