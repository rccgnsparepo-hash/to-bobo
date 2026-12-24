package com.faratech.faraflick;

import android.graphics.Color;
import android.os.Build;
import android.os.Bundle;
import android.view.View;
import android.view.Window;
import android.webkit.JavascriptInterface;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.BridgeWebViewClient;
import java.lang.reflect.Method;
import java.util.List;

public class MainActivity extends BridgeActivity {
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
                    int bottomPad = Math.max(sysBars.bottom, ime.bottom);
                    v.setPadding(sysBars.left, sysBars.top, sysBars.right, bottomPad);
                    return WindowInsetsCompat.CONSUMED;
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
                webView.addJavascriptInterface(new FlickAndroidBridge(), "FlickAndroid");

                // Gracefully recover if Android kills the WebView renderer in low memory
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    final WebViewClient existingClient = this.bridge.getWebView().getWebViewClient();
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
