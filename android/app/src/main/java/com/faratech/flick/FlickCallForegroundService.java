package com.faratech.flick;

import android.Manifest;
import android.app.Notification;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.pm.ServiceInfo;
import android.graphics.Color;
import android.media.AudioAttributes;
import android.media.AudioDeviceCallback;
import android.media.AudioDeviceInfo;
import android.media.AudioFocusRequest;
import android.media.AudioManager;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.PowerManager;
import android.util.Log;
import androidx.core.app.NotificationCompat;
import androidx.core.content.ContextCompat;
import java.util.List;
import org.json.JSONArray;

/**
 * Android 14+ compliant active-call foreground service (`phoneCall|microphone|camera`).
 * Keeps ongoing audio/video calls alive when navigating, minimizing, or locking the screen,
 * manages AudioManager communication focus & routing (speaker/earpiece/Bluetooth/wired),
 * and anchors the notification chronometer to the authoritative connected timestamp.
 */
public class FlickCallForegroundService extends Service {
    private static final String TAG = "FlickCallFGS";
    private static final int ACTIVE_CALL_NOTIF_ID = 53010;
    private static final long MAX_WAKE_LOCK_MS = 4L * 60L * 60L * 1000L; // 4h safety cap

    private static volatile boolean running = false;
    private static volatile String activeCallerName = "Flick Call";
    private static volatile String activeCallType = "audio";
    private static volatile String activeCallId = "";
    private static volatile String activeCallerId = "";
    private static volatile long activeConnectedAtMs = 0L;

    private PowerManager.WakeLock wakeLock;
    private AudioManager audioManager;
    private AudioFocusRequest audioFocusRequest;
    private AudioDeviceCallback audioDeviceCallback;

    public static void startSafely(
        Context context,
        String callerName,
        String callType,
        String callId,
        String callerId,
        long connectedAtMs
    ) {
        if (context == null) return;
        Context appCtx = context.getApplicationContext();
        Intent intent = new Intent(appCtx, FlickCallForegroundService.class);
        intent.putExtra("caller_name", callerName != null ? callerName : "Flick Call");
        intent.putExtra("call_type", callType != null ? callType : "audio");
        intent.putExtra("call_id", callId != null ? callId : "");
        intent.putExtra("caller_id", callerId != null ? callerId : "");
        intent.putExtra("connected_at_ms", connectedAtMs);
        try {
            ContextCompat.startForegroundService(appCtx, intent);
        } catch (Throwable t) {
            Log.w(TAG, "Unable to start active-call service: " + t.getMessage());
        }
    }

    public static void updateNotification(
        Context context,
        String callerName,
        String callType,
        long connectedAtMs
    ) {
        if (context == null || !running) return;
        activeCallerName = callerName != null ? callerName : activeCallerName;
        activeCallType = callType != null ? callType : activeCallType;
        if (connectedAtMs > 0L) activeConnectedAtMs = connectedAtMs;
        try {
            NotificationManager nm = (NotificationManager) context
                .getApplicationContext()
                .getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm != null) {
                nm.notify(
                    ACTIVE_CALL_NOTIF_ID,
                    buildNotification(
                        context.getApplicationContext(),
                        activeCallerName,
                        activeCallType,
                        activeCallId,
                        activeCallerId,
                        activeConnectedAtMs
                    )
                );
            }
        } catch (Throwable ignored) {}
    }

    public static void stopSafely(Context context) {
        if (context == null) return;
        resetAudioMode(context.getApplicationContext());
        try {
            context.getApplicationContext().stopService(
                new Intent(context.getApplicationContext(), FlickCallForegroundService.class)
            );
        } catch (Throwable ignored) {}
    }

    public static boolean isRunning() {
        return running;
    }

    public static boolean setAudioRoute(Context context, String route) {
        if (context == null || route == null) return false;
        try {
            AudioManager am = (AudioManager) context
                .getApplicationContext()
                .getSystemService(Context.AUDIO_SERVICE);
            if (am == null) return false;

            am.setMode(AudioManager.MODE_IN_COMMUNICATION);

            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                String normalized = route.trim().toLowerCase();
                if ("speaker".equals(normalized)) {
                    for (AudioDeviceInfo dev : am.getAvailableCommunicationDevices()) {
                        if (dev.getType() == AudioDeviceInfo.TYPE_BUILTIN_SPEAKER) {
                            return am.setCommunicationDevice(dev);
                        }
                    }
                    am.setSpeakerphoneOn(true);
                    return true;
                } else if ("bluetooth".equals(normalized)) {
                    for (AudioDeviceInfo dev : am.getAvailableCommunicationDevices()) {
                        int t = dev.getType();
                        if (t == AudioDeviceInfo.TYPE_BLUETOOTH_SCO
                            || t == AudioDeviceInfo.TYPE_BLUETOOTH_A2DP
                            || t == AudioDeviceInfo.TYPE_BLE_HEADSET) {
                            return am.setCommunicationDevice(dev);
                        }
                    }
                } else if ("wired".equals(normalized)) {
                    for (AudioDeviceInfo dev : am.getAvailableCommunicationDevices()) {
                        int t = dev.getType();
                        if (t == AudioDeviceInfo.TYPE_WIRED_HEADSET
                            || t == AudioDeviceInfo.TYPE_WIRED_HEADPHONES
                            || t == AudioDeviceInfo.TYPE_USB_HEADSET) {
                            return am.setCommunicationDevice(dev);
                        }
                    }
                } else {
                    for (AudioDeviceInfo dev : am.getAvailableCommunicationDevices()) {
                        if (dev.getType() == AudioDeviceInfo.TYPE_BUILTIN_EARPIECE) {
                            return am.setCommunicationDevice(dev);
                        }
                    }
                    am.clearCommunicationDevice();
                    return true;
                }
            }

            // Legacy routing fallback (API < 31)
            String normalized = route.trim().toLowerCase();
            if ("speaker".equals(normalized)) {
                am.stopBluetoothSco();
                am.setBluetoothScoOn(false);
                am.setSpeakerphoneOn(true);
            } else if ("bluetooth".equals(normalized)) {
                am.setSpeakerphoneOn(false);
                am.startBluetoothSco();
                am.setBluetoothScoOn(true);
            } else {
                am.stopBluetoothSco();
                am.setBluetoothScoOn(false);
                am.setSpeakerphoneOn(false);
            }
            return true;
        } catch (Throwable t) {
            Log.w(TAG, "setAudioRoute error: " + t.getMessage());
            return false;
        }
    }

    public static String getAvailableAudioRoutesJson(Context context) {
        JSONArray arr = new JSONArray();
        arr.put("earpiece");
        arr.put("speaker");
        try {
            AudioManager am = (AudioManager) context
                .getApplicationContext()
                .getSystemService(Context.AUDIO_SERVICE);
            if (am != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                boolean hasBt = false;
                boolean hasWired = false;
                List<AudioDeviceInfo> devices = am.getAvailableCommunicationDevices();
                for (AudioDeviceInfo dev : devices) {
                    int t = dev.getType();
                    if (t == AudioDeviceInfo.TYPE_BLUETOOTH_SCO
                        || t == AudioDeviceInfo.TYPE_BLUETOOTH_A2DP
                        || t == AudioDeviceInfo.TYPE_BLE_HEADSET) {
                        hasBt = true;
                    }
                    if (t == AudioDeviceInfo.TYPE_WIRED_HEADSET
                        || t == AudioDeviceInfo.TYPE_WIRED_HEADPHONES
                        || t == AudioDeviceInfo.TYPE_USB_HEADSET) {
                        hasWired = true;
                    }
                }
                if (hasBt) arr.put("bluetooth");
                if (hasWired) arr.put("wired");
            }
        } catch (Throwable ignored) {}
        return arr.toString();
    }

    private static void resetAudioMode(Context appCtx) {
        try {
            AudioManager am = (AudioManager) appCtx.getSystemService(Context.AUDIO_SERVICE);
            if (am != null) {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                    am.clearCommunicationDevice();
                } else {
                    am.stopBluetoothSco();
                    am.setBluetoothScoOn(false);
                }
                am.setSpeakerphoneOn(false);
                am.setMode(AudioManager.MODE_NORMAL);
            }
        } catch (Throwable ignored) {}
    }

    private static Notification buildNotification(
        Context ctx,
        String callerName,
        String callType,
        String callId,
        String callerId,
        long connectedAtMs
    ) {
        Intent tap = new Intent(ctx, MainActivity.class);
        tap.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        int piFlags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            piFlags |= PendingIntent.FLAG_IMMUTABLE;
        }
        PendingIntent openPi = PendingIntent.getActivity(ctx, ACTIVE_CALL_NOTIF_ID, tap, piFlags);

        Intent endIntent = new Intent(ctx, FlickCallActionReceiver.class);
        endIntent.setAction(FlickCallActionReceiver.ACTION_END_ACTIVE);
        endIntent.putExtra("call_id", callId);
        endIntent.putExtra("caller_id", callerId);
        PendingIntent endPi = PendingIntent.getBroadcast(ctx, 53103, endIntent, piFlags);

        boolean isConnected = connectedAtMs > 0L;
        String subtitle = isConnected
            ? ("video".equalsIgnoreCase(callType) ? "Ongoing video call" : "Ongoing voice call")
            : ("video".equalsIgnoreCase(callType) ? "Connecting video call…" : "Connecting voice call…");

        NotificationCompat.Builder b = new NotificationCompat.Builder(
            ctx,
            FlickNotificationChannels.CHANNEL_CALLS_ALERT
        )
            .setSmallIcon(R.drawable.ic_stat_onesignal_default)
            .setColor(Color.parseColor("#C5E863"))
            .setContentTitle(callerName)
            .setContentText(subtitle)
            .setOngoing(true)
            .setSilent(true)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setCategory(NotificationCompat.CATEGORY_CALL)
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setContentIntent(openPi)
            .addAction(0, "End call", endPi);

        if (isConnected) {
            b.setWhen(connectedAtMs).setShowWhen(true).setUsesChronometer(true);
        } else {
            b.setShowWhen(false).setUsesChronometer(false);
        }

        return b.build();
    }

    @Override
    public void onCreate() {
        super.onCreate();
        FlickNotificationChannels.ensureAll(getApplicationContext());
        audioManager = (AudioManager) getSystemService(Context.AUDIO_SERVICE);
        registerAudioDeviceCallback();
    }

    private void registerAudioDeviceCallback() {
        if (audioManager == null || Build.VERSION.SDK_INT < Build.VERSION_CODES.M) return;
        try {
            audioDeviceCallback = new AudioDeviceCallback() {
                @Override
                public void onAudioDevicesAdded(AudioDeviceInfo[] addedDevices) {
                    notifyAudioRoutesChanged();
                }

                @Override
                public void onAudioDevicesRemoved(AudioDeviceInfo[] removedDevices) {
                    notifyAudioRoutesChanged();
                }
            };
            audioManager.registerAudioDeviceCallback(
                audioDeviceCallback,
                new Handler(Looper.getMainLooper())
            );
        } catch (Throwable ignored) {}
    }

    private void notifyAudioRoutesChanged() {
        try {
            Intent i = new Intent(FlickCallManager.ACTION_AUDIO_ROUTES_CHANGED);
            i.setPackage(getPackageName());
            sendBroadcast(i);
        } catch (Throwable ignored) {}
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent != null) {
            if (intent.getStringExtra("caller_name") != null) {
                activeCallerName = intent.getStringExtra("caller_name");
            }
            if (intent.getStringExtra("call_type") != null) {
                activeCallType = intent.getStringExtra("call_type");
            }
            if (intent.getStringExtra("call_id") != null) {
                activeCallId = intent.getStringExtra("call_id");
            }
            if (intent.getStringExtra("caller_id") != null) {
                activeCallerId = intent.getStringExtra("caller_id");
            }
            long cAt = intent.getLongExtra("connected_at_ms", 0L);
            if (cAt > 0L) activeConnectedAtMs = cAt;
        }

        Notification notif = buildNotification(
            this,
            activeCallerName,
            activeCallType,
            activeCallId,
            activeCallerId,
            activeConnectedAtMs
        );

        try {
            if (Build.VERSION.SDK_INT >= 34) {
                int fgsType = ServiceInfo.FOREGROUND_SERVICE_TYPE_PHONE_CALL;
                if (ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO)
                    == PackageManager.PERMISSION_GRANTED) {
                    fgsType |= ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE;
                }
                if ("video".equalsIgnoreCase(activeCallType)
                    && ContextCompat.checkSelfPermission(this, Manifest.permission.CAMERA)
                    == PackageManager.PERMISSION_GRANTED) {
                    fgsType |= ServiceInfo.FOREGROUND_SERVICE_TYPE_CAMERA;
                }
                try {
                    startForeground(ACTIVE_CALL_NOTIF_ID, notif, fgsType);
                } catch (SecurityException se) {
                    // Fallback strictly to phoneCall if OEM rejects camera FGS during background transition
                    startForeground(ACTIVE_CALL_NOTIF_ID, notif, ServiceInfo.FOREGROUND_SERVICE_TYPE_PHONE_CALL);
                }
            } else {
                startForeground(ACTIVE_CALL_NOTIF_ID, notif);
            }
            running = true;
            acquireWakeLockAndAudioFocus();
        } catch (Throwable t) {
            Log.w(TAG, "startForeground failed: " + t.getMessage());
            stopSelf();
        }
        return START_NOT_STICKY;
    }

    private void acquireWakeLockAndAudioFocus() {
        try {
            if (wakeLock == null) {
                PowerManager pm = (PowerManager) getSystemService(Context.POWER_SERVICE);
                if (pm != null) {
                    wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "Flick:ActiveCallWakeLock");
                    wakeLock.setReferenceCounted(false);
                }
            }
            if (wakeLock != null && !wakeLock.isHeld()) {
                wakeLock.acquire(MAX_WAKE_LOCK_MS);
            }
        } catch (Throwable ignored) {}

        try {
            if (audioManager != null) {
                audioManager.setMode(AudioManager.MODE_IN_COMMUNICATION);
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    audioFocusRequest = new AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT)
                        .setAudioAttributes(
                            new AudioAttributes.Builder()
                                .setUsage(AudioAttributes.USAGE_VOICE_COMMUNICATION)
                                .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                                .build()
                        )
                        .setOnAudioFocusChangeListener(focusChange -> {})
                        .build();
                    audioManager.requestAudioFocus(audioFocusRequest);
                } else {
                    audioManager.requestAudioFocus(
                        null,
                        AudioManager.STREAM_VOICE_CALL,
                        AudioManager.AUDIOFOCUS_GAIN_TRANSIENT
                    );
                }
            }
        } catch (Throwable ignored) {}
    }

    @Override
    public void onDestroy() {
        running = false;
        activeConnectedAtMs = 0L;
        try {
            if (wakeLock != null && wakeLock.isHeld()) {
                wakeLock.release();
            }
            wakeLock = null;
        } catch (Throwable ignored) {}
        try {
            if (audioManager != null) {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M && audioDeviceCallback != null) {
                    audioManager.unregisterAudioDeviceCallback(audioDeviceCallback);
                    audioDeviceCallback = null;
                }
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && audioFocusRequest != null) {
                    audioManager.abandonAudioFocusRequest(audioFocusRequest);
                }
            }
        } catch (Throwable ignored) {}
        resetAudioMode(getApplicationContext());
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
