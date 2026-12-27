package com.faratech.faraflick;

import android.content.Context;
import android.content.SharedPreferences;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.NetworkRequest;
import android.os.Build;
import android.util.Log;
import androidx.annotation.NonNull;

/**
 * Battery-friendly ConnectivityManager.NetworkCallback monitor (zero polling).
 * Detects when the device regains internet connectivity, triggers deferred WorkManager
 * sync, and invokes an optional callback to notify the active WebView.
 */
public class FlickNetworkMonitor {
    private static final String TAG = "FlickNetworkMonitor";
    private static final String BG_PREFS = "flick_background_prefs";

    public interface Listener {
        void onConnectivityChanged(boolean connected);
    }

    private final Context appContext;
    private final Listener listener;
    private ConnectivityManager connectivityManager;
    private ConnectivityManager.NetworkCallback networkCallback;
    private volatile boolean registered = false;
    private volatile boolean lastConnected = true;

    public FlickNetworkMonitor(Context context, Listener listener) {
        this.appContext = context.getApplicationContext();
        this.listener = listener;
        this.lastConnected = isConnected(this.appContext);
    }

    public void register() {
        if (registered) return;
        try {
            connectivityManager = (ConnectivityManager) appContext.getSystemService(Context.CONNECTIVITY_SERVICE);
            if (connectivityManager == null) return;

            networkCallback = new ConnectivityManager.NetworkCallback() {
                @Override
                public void onAvailable(@NonNull Network network) {
                    boolean wasDisconnected = !lastConnected;
                    lastConnected = true;
                    if (listener != null) listener.onConnectivityChanged(true);
                    if (wasDisconnected) {
                        SharedPreferences prefs = appContext.getSharedPreferences(BG_PREFS, Context.MODE_PRIVATE);
                        boolean syncEnabled = prefs.getBoolean("backgroundSyncEnabled", true);
                        boolean loggedIn = prefs.getBoolean("userLoggedIn", false);
                        boolean dataSaving = prefs.getBoolean("dataSavingMode", false);
                        if (syncEnabled && loggedIn) {
                            FlickSyncWorker.enqueueImmediateSync(appContext, "network_restored", dataSaving);
                        }
                    }
                }

                @Override
                public void onLost(@NonNull Network network) {
                    boolean stillConnected = isConnected(appContext);
                    lastConnected = stillConnected;
                    if (!stillConnected && listener != null) {
                        listener.onConnectivityChanged(false);
                    }
                }
            };

            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
                connectivityManager.registerDefaultNetworkCallback(networkCallback);
            } else {
                NetworkRequest req = new NetworkRequest.Builder()
                    .addCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
                    .build();
                connectivityManager.registerNetworkCallback(req, networkCallback);
            }
            registered = true;
        } catch (Throwable t) {
            Log.w(TAG, "Unable to register NetworkCallback: " + t.getMessage());
        }
    }

    public void unregister() {
        if (!registered || connectivityManager == null || networkCallback == null) return;
        try {
            connectivityManager.unregisterNetworkCallback(networkCallback);
        } catch (Throwable ignored) {}
        registered = false;
    }

    public static boolean isConnected(Context context) {
        if (context == null) return false;
        try {
            ConnectivityManager cm = (ConnectivityManager) context.getSystemService(Context.CONNECTIVITY_SERVICE);
            if (cm == null) return false;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                Network active = cm.getActiveNetwork();
                if (active == null) return false;
                NetworkCapabilities caps = cm.getNetworkCapabilities(active);
                return caps != null && caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET);
            } else {
                android.net.NetworkInfo info = cm.getActiveNetworkInfo();
                return info != null && info.isConnected();
            }
        } catch (Throwable ignored) {
            return false;
        }
    }
}
