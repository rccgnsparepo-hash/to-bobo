package com.faratech.flick;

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
 * Detects both network availability and NET_CAPABILITY_VALIDATED transitions
 * (e.g. leaving captive Wi-Fi or regaining real cellular data after Doze/reboot),
 * re-checks OneSignal readiness, triggers expedited WorkManager sync, and notifies
 * the active WebView if present.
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
    private volatile boolean lastValidated = false;

    public FlickNetworkMonitor(Context context, Listener listener) {
        this.appContext = context.getApplicationContext();
        this.listener = listener;
        this.lastValidated = isValidated(this.appContext);
    }

    private void onRealInternetRestored(String reason) {
        if (listener != null) {
            listener.onConnectivityChanged(true);
        }
        try {
            SharedPreferences prefs = appContext.getSharedPreferences(BG_PREFS, Context.MODE_PRIVATE);
            boolean syncEnabled = prefs.getBoolean("backgroundSyncEnabled", true);
            boolean loggedIn = prefs.getBoolean("userLoggedIn", false);
            boolean dataSaving = prefs.getBoolean("dataSavingMode", false);
            if (loggedIn) {
                FlickOneSignalManager.ensureBootOptIn(appContext);
                if (syncEnabled) {
                    FlickSyncWorker.enqueueImmediateSync(appContext, reason, dataSaving);
                }
            }
        } catch (Throwable t) {
            Log.w(TAG, "onRealInternetRestored failed: " + t.getMessage());
        }
    }

    public void register() {
        if (registered) return;
        try {
            connectivityManager = (ConnectivityManager) appContext.getSystemService(Context.CONNECTIVITY_SERVICE);
            if (connectivityManager == null) return;

            networkCallback = new ConnectivityManager.NetworkCallback() {
                @Override
                public void onAvailable(@NonNull Network network) {
                    boolean nowValidated = isValidated(appContext);
                    if (nowValidated && !lastValidated) {
                        lastValidated = true;
                        onRealInternetRestored("network_restored");
                    } else if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M && !lastValidated) {
                        lastValidated = true;
                        onRealInternetRestored("network_restored");
                    }
                }

                @Override
                public void onCapabilitiesChanged(
                    @NonNull Network network,
                    @NonNull NetworkCapabilities caps
                ) {
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                        boolean hasInternet = caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET);
                        boolean validated = caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED);
                        boolean ready = hasInternet && validated;
                        boolean wasReady = lastValidated;
                        lastValidated = ready;
                        if (ready && !wasReady) {
                            Log.i(TAG, "Validated internet connectivity restored.");
                            onRealInternetRestored("network_validated");
                        } else if (!ready && wasReady && !isValidated(appContext)) {
                            if (listener != null) listener.onConnectivityChanged(false);
                        }
                    }
                }

                @Override
                public void onLost(@NonNull Network network) {
                    boolean stillReady = isValidated(appContext);
                    boolean wasReady = lastValidated;
                    lastValidated = stillReady;
                    if (!stillReady && wasReady && listener != null) {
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

    public static boolean isValidated(Context context) {
        if (context == null) return false;
        try {
            ConnectivityManager cm = (ConnectivityManager) context.getSystemService(Context.CONNECTIVITY_SERVICE);
            if (cm == null) return false;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                Network active = cm.getActiveNetwork();
                if (active == null) return false;
                NetworkCapabilities caps = cm.getNetworkCapabilities(active);
                return caps != null
                    && caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
                    && caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED);
            } else {
                return isConnected(context);
            }
        } catch (Throwable ignored) {
            return false;
        }
    }
}
