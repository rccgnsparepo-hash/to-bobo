package com.faratech.flick;

import android.app.Application;

/**
 * Custom Application class for Flick.
 * Ensures notification channels and OneSignal SDK are initialized at process start
 * before any Activity launches or background push event arrives.
 */
public class FlickApplication extends Application {
    @Override
    public void onCreate() {
        super.onCreate();
        FlickNotificationChannels.ensureAll(this);
        FlickOneSignalManager.initialize(this);
    }
}
