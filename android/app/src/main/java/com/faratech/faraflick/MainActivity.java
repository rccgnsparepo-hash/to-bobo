package com.faratech.faraflick;

import android.os.Bundle;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;
import com.getcapacitor.BridgeActivity;
import java.lang.reflect.Method;
import java.util.List;

public class MainActivity extends BridgeActivity {
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        try {
            if (this.bridge != null && this.bridge.getWebView() != null) {
                WebView webView = this.bridge.getWebView();
                webView.addJavascriptInterface(new FlickAndroidBridge(), "FlickAndroid");
            }
        } catch (Throwable ignored) {
            // Never crash startup if WebView bridge is not ready yet
        }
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
    }
}

