package com.faratech.flick;

import android.app.Notification;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Color;
import android.graphics.drawable.Icon;
import android.media.MediaMetadata;
import android.media.session.MediaSession;
import android.media.session.PlaybackState;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.SystemClock;
import android.util.Log;
import androidx.core.content.ContextCompat;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.json.JSONObject;

/**
 * Native Android MediaSession + MediaStyle foreground playback service for Flick Music.
 * Surfaces live track artwork, live duration scrubber, Play/Pause, Previous, Next, Shuffle,
 * and Stop controls directly on the Android lock screen and notification shade.
 */
public class FlickMusicForegroundService extends Service {
    private static final String TAG = "FlickMusicService";

    public static final int MUSIC_NOTIF_ID = 42420;
    public static final String ACTION_MUSIC_CONTROL = "com.faratech.flick.MUSIC_CONTROL";

    private static final String ACTION_SYNC = "com.faratech.flick.music.SYNC";
    private static final String ACTION_CMD_PREV = "com.faratech.flick.music.PREV";
    private static final String ACTION_CMD_TOGGLE = "com.faratech.flick.music.TOGGLE";
    private static final String ACTION_CMD_PLAY = "com.faratech.flick.music.PLAY";
    private static final String ACTION_CMD_PAUSE = "com.faratech.flick.music.PAUSE";
    private static final String ACTION_CMD_NEXT = "com.faratech.flick.music.NEXT";
    private static final String ACTION_CMD_SHUFFLE = "com.faratech.flick.music.SHUFFLE";
    private static final String ACTION_CMD_STOP = "com.faratech.flick.music.STOP";

    private static final String CUSTOM_ACTION_SHUFFLE = "toggle_shuffle";

    private static volatile boolean running = false;

    private MediaSession mediaSession;
    private NotificationManager notificationManager;
    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private final ExecutorService artworkExecutor = Executors.newSingleThreadExecutor();

    private String currentTrackId = "";
    private String currentTitle = "Flick Music";
    private String currentArtist = "";
    private String currentAlbum = "Flick Music";
    private String currentLyric = "";
    private String currentArtworkUrl = "";
    private String currentDeepLinkUrl = "/music";
    private boolean currentPlaying = false;
    private boolean currentShuffle = false;
    private long currentPositionMs = 0L;
    private long currentDurationMs = 0L;

    private String cachedArtworkUrl = "";
    private Bitmap cachedArtworkBitmap = null;

    public static void syncSafely(Context ctx, String json) {
        if (ctx == null || json == null || json.isEmpty()) return;
        try {
            JSONObject obj = new JSONObject(json);
            boolean isPlaying = obj.optBoolean("isPlaying", false);
            boolean lyricOnly = obj.optBoolean("lyricOnly", false);
            if (lyricOnly && !running) {
                return;
            }
            if (!running && !isPlaying) {
                return;
            }
            Context appCtx = ctx.getApplicationContext();
            FlickNotificationChannels.ensureAll(appCtx);

            Intent intent = new Intent(appCtx, FlickMusicForegroundService.class);
            intent.setAction(ACTION_SYNC);
            intent.putExtra("payload", json);

            if (running) {
                appCtx.startService(intent);
            } else {
                ContextCompat.startForegroundService(appCtx, intent);
            }
        } catch (Throwable t) {
            Log.w(TAG, "syncSafely failed: " + t.getMessage());
        }
    }

    public static void stopSafely(Context ctx) {
        if (ctx == null) return;
        Context appCtx = ctx.getApplicationContext();
        try {
            if (running) {
                Intent stop = new Intent(appCtx, FlickMusicForegroundService.class);
                stop.setAction(ACTION_CMD_STOP);
                appCtx.startService(stop);
            } else {
                NotificationManager nm =
                    (NotificationManager) appCtx.getSystemService(Context.NOTIFICATION_SERVICE);
                if (nm != null) nm.cancel(MUSIC_NOTIF_ID);
            }
        } catch (Throwable t) {
            try {
                appCtx.stopService(new Intent(appCtx, FlickMusicForegroundService.class));
            } catch (Throwable ignored) {}
        }
    }

    @Override
    public void onCreate() {
        super.onCreate();
        FlickNotificationChannels.ensureAll(getApplicationContext());
        notificationManager = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);

        mediaSession = new MediaSession(this, "FlickMusicSession");
        mediaSession.setCallback(new MediaSession.Callback() {
            @Override
            public void onPlay() {
                currentPlaying = true;
                updateMediaSessionAndNotification(false);
                emitControlAction("play", -1.0);
            }

            @Override
            public void onPause() {
                currentPlaying = false;
                updateMediaSessionAndNotification(false);
                emitControlAction("pause", -1.0);
            }

            @Override
            public void onSkipToPrevious() {
                emitControlAction("previous", -1.0);
            }

            @Override
            public void onSkipToNext() {
                emitControlAction("next", -1.0);
            }

            @Override
            public void onSeekTo(long posMs) {
                currentPositionMs = Math.max(0L, posMs);
                updateMediaSessionAndNotification(false);
                emitControlAction("seek", posMs / 1000.0);
            }

            @Override
            public void onStop() {
                emitControlAction("stop", -1.0);
                shutdownService();
            }

            @Override
            public void onCustomAction(String action, Bundle extras) {
                if (CUSTOM_ACTION_SHUFFLE.equals(action)) {
                    currentShuffle = !currentShuffle;
                    updateMediaSessionAndNotification(false);
                    emitControlAction("shuffle", -1.0);
                }
            }
        });
        mediaSession.setActive(true);
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent == null) {
            return START_NOT_STICKY;
        }

        String action = intent.getAction();
        if (ACTION_CMD_STOP.equals(action)) {
            emitControlAction("stop", -1.0);
            shutdownService();
            return START_NOT_STICKY;
        }
        if (ACTION_CMD_PREV.equals(action)) {
            emitControlAction("previous", -1.0);
            return START_NOT_STICKY;
        }
        if (ACTION_CMD_NEXT.equals(action)) {
            emitControlAction("next", -1.0);
            return START_NOT_STICKY;
        }
        if (ACTION_CMD_TOGGLE.equals(action)) {
            currentPlaying = !currentPlaying;
            updateMediaSessionAndNotification(true);
            emitControlAction("toggle", -1.0);
            return START_NOT_STICKY;
        }
        if (ACTION_CMD_PLAY.equals(action)) {
            currentPlaying = true;
            updateMediaSessionAndNotification(true);
            emitControlAction("play", -1.0);
            return START_NOT_STICKY;
        }
        if (ACTION_CMD_PAUSE.equals(action)) {
            currentPlaying = false;
            updateMediaSessionAndNotification(false);
            emitControlAction("pause", -1.0);
            return START_NOT_STICKY;
        }
        if (ACTION_CMD_SHUFFLE.equals(action)) {
            currentShuffle = !currentShuffle;
            updateMediaSessionAndNotification(false);
            emitControlAction("shuffle", -1.0);
            return START_NOT_STICKY;
        }

        boolean lyricOnly = false;
        String payload = intent.getStringExtra("payload");
        if (payload != null && !payload.isEmpty()) {
            try {
                JSONObject obj = new JSONObject(payload);
                lyricOnly = obj.optBoolean("lyricOnly", false);

                if (lyricOnly) {
                    if (!running) {
                        return START_NOT_STICKY;
                    }
                    String targetTrackId = obj.optString("trackId", currentTrackId);
                    if (!currentTrackId.isEmpty() && targetTrackId != null && !targetTrackId.isEmpty() && !currentTrackId.equals(targetTrackId)) {
                        return START_NOT_STICKY;
                    }
                    String nextLyric = sanitizeLyric(obj.optString("currentLyric", ""));
                    if (nextLyric.equals(currentLyric)) {
                        return START_NOT_STICKY;
                    }
                    currentLyric = nextLyric;
                    if (obj.has("currentTimeMs")) {
                        currentPositionMs = Math.max(0L, obj.optLong("currentTimeMs", currentPositionMs));
                    }
                    updateMediaSessionAndNotification(false, true);
                    return START_NOT_STICKY;
                }

                String nextTrackId = obj.optString("trackId", currentTrackId);
                String safeNextTrackId = nextTrackId != null ? nextTrackId : "";
                boolean trackChanged = !safeNextTrackId.equals(currentTrackId);
                String nextTitle = obj.optString("title", "Flick Music");
                String nextArtist = obj.optString("artist", "");
                String nextAlbum = obj.optString("album", "Flick Music");
                String nextArtworkUrl = obj.optString("artworkUrl", "");
                String nextDeepLink = obj.optString("deepLinkUrl", "/music");

                currentTrackId = safeNextTrackId;
                currentTitle = (nextTitle != null && !nextTitle.isEmpty()) ? nextTitle : "Flick Music";
                currentArtist = nextArtist != null ? nextArtist : "";
                currentAlbum = (nextAlbum != null && !nextAlbum.isEmpty()) ? nextAlbum : "Flick Music";
                currentDeepLinkUrl = (nextDeepLink != null && !nextDeepLink.isEmpty()) ? nextDeepLink : "/music";
                if (obj.has("currentLyric")) {
                    currentLyric = sanitizeLyric(obj.optString("currentLyric", ""));
                } else if (trackChanged) {
                    currentLyric = "";
                }
                currentPlaying = obj.optBoolean("isPlaying", false);
                currentShuffle = obj.optBoolean("shuffle", false);
                currentPositionMs = Math.max(0L, obj.optLong("currentTimeMs", 0L));
                currentDurationMs = Math.max(currentPositionMs, obj.optLong("durationMs", 0L));

                if (nextArtworkUrl != null && !nextArtworkUrl.equals(currentArtworkUrl)) {
                    currentArtworkUrl = nextArtworkUrl;
                    if (currentArtworkUrl.isEmpty()) {
                        cachedArtworkUrl = "";
                        cachedArtworkBitmap = null;
                    } else {
                        fetchArtworkAsync(currentArtworkUrl);
                    }
                }
            } catch (Throwable t) {
                Log.w(TAG, "Failed to parse music payload: " + t.getMessage());
            }
        }

        updateMediaSessionAndNotification(!running || currentPlaying, false);
        return START_NOT_STICKY;
    }

    private static String sanitizeLyric(String raw) {
        if (raw == null) return "";
        String cleaned = raw.replace('\n', ' ').replace('\r', ' ').trim();
        if (cleaned.length() > 120) {
            return cleaned.substring(0, 117) + "...";
        }
        return cleaned;
    }

    private void updateMediaSessionAndNotification(boolean promoteForeground) {
        updateMediaSessionAndNotification(promoteForeground, false);
    }

    private void updateMediaSessionAndNotification(boolean promoteForeground, boolean silentUpdate) {
        if (mediaSession == null) return;

        try {
            mediaSession.setActive(true);

            MediaMetadata.Builder meta = new MediaMetadata.Builder()
                .putString(MediaMetadata.METADATA_KEY_TITLE, currentTitle)
                .putString(MediaMetadata.METADATA_KEY_ARTIST, currentArtist)
                .putString(MediaMetadata.METADATA_KEY_ALBUM, currentAlbum)
                .putLong(MediaMetadata.METADATA_KEY_DURATION, currentDurationMs);

            if (!currentLyric.isEmpty()) {
                meta.putString(MediaMetadata.METADATA_KEY_DISPLAY_SUBTITLE, currentLyric);
            }

            if (cachedArtworkBitmap != null && !cachedArtworkBitmap.isRecycled()) {
                meta.putBitmap(MediaMetadata.METADATA_KEY_ALBUM_ART, cachedArtworkBitmap);
                meta.putBitmap(MediaMetadata.METADATA_KEY_DISPLAY_ICON, cachedArtworkBitmap);
            }
            mediaSession.setMetadata(meta.build());

            long actions =
                PlaybackState.ACTION_PLAY
                    | PlaybackState.ACTION_PAUSE
                    | PlaybackState.ACTION_PLAY_PAUSE
                    | PlaybackState.ACTION_SKIP_TO_PREVIOUS
                    | PlaybackState.ACTION_SKIP_TO_NEXT
                    | PlaybackState.ACTION_SEEK_TO
                    | PlaybackState.ACTION_STOP;

            PlaybackState.Builder pb = new PlaybackState.Builder()
                .setActions(actions)
                .setState(
                    currentPlaying ? PlaybackState.STATE_PLAYING : PlaybackState.STATE_PAUSED,
                    currentPositionMs,
                    currentPlaying ? 1.0f : 0.0f,
                    SystemClock.elapsedRealtime()
                );

            pb.addCustomAction(
                new PlaybackState.CustomAction.Builder(
                    CUSTOM_ACTION_SHUFFLE,
                    currentShuffle ? "Shuffle: On" : "Shuffle: Off",
                    currentShuffle ? R.drawable.ic_music_shuffle_on : R.drawable.ic_music_shuffle
                ).build()
            );

            mediaSession.setPlaybackState(pb.build());
        } catch (Throwable t) {
            Log.w(TAG, "MediaSession update failed: " + t.getMessage());
        }

        Notification notif = buildNotification();
        if (notif == null) return;

        try {
            if (silentUpdate && running) {
                if (notificationManager != null) {
                    notificationManager.notify(MUSIC_NOTIF_ID, notif);
                }
            } else if (!running || promoteForeground || currentPlaying) {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    startForeground(
                        MUSIC_NOTIF_ID,
                        notif,
                        ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK
                    );
                } else {
                    startForeground(MUSIC_NOTIF_ID, notif);
                }
                running = true;
            } else {
                // Keep lock-screen & shade MediaStyle controls visible when paused, while letting user dismiss
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
                    stopForeground(STOP_FOREGROUND_DETACH);
                } else {
                    stopForeground(false);
                }
                if (notificationManager != null) {
                    notificationManager.notify(MUSIC_NOTIF_ID, notif);
                }
            }
        } catch (Throwable t) {
            Log.w(TAG, "Notification/foreground update failed: " + t.getMessage());
            if (notificationManager != null) {
                try {
                    notificationManager.notify(MUSIC_NOTIF_ID, notif);
                } catch (Throwable ignored) {}
            }
        }
    }

    private Notification buildNotification() {
        try {
            String safeDeepLink = currentDeepLinkUrl.startsWith("/")
                ? currentDeepLinkUrl
                : "/" + currentDeepLinkUrl;

            Intent openIntent = new Intent(
                Intent.ACTION_VIEW,
                Uri.parse("flick:/" + safeDeepLink),
                this,
                MainActivity.class
            );
            openIntent.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
            openIntent.putExtra("flick_music_deep_link", safeDeepLink);

            int piFlags = PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE;
            PendingIntent contentPi = PendingIntent.getActivity(this, 42400, openIntent, piFlags);

            PendingIntent shufflePi = buildServicePi(ACTION_CMD_SHUFFLE, 42401);
            PendingIntent prevPi = buildServicePi(ACTION_CMD_PREV, 42402);
            PendingIntent togglePi = buildServicePi(
                currentPlaying ? ACTION_CMD_PAUSE : ACTION_CMD_PLAY,
                42403
            );
            PendingIntent nextPi = buildServicePi(ACTION_CMD_NEXT, 42404);
            PendingIntent stopPi = buildServicePi(ACTION_CMD_STOP, 42405);

            Notification.Builder builder = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
                ? new Notification.Builder(this, FlickNotificationChannels.CHANNEL_MUSIC_PLAYBACK)
                : new Notification.Builder(this);

            Notification.MediaStyle mediaStyle = new Notification.MediaStyle()
                .setMediaSession(mediaSession.getSessionToken())
                .setShowActionsInCompactView(1, 2, 3);

            String displayContentText = !currentLyric.isEmpty()
                ? currentLyric
                : (currentArtist.isEmpty() ? "Flick Music" : currentArtist);
            String displaySubText = !currentLyric.isEmpty()
                ? (currentArtist.isEmpty() ? currentAlbum : currentArtist)
                : currentAlbum;

            builder
                .setSmallIcon(R.drawable.ic_stat_onesignal_default)
                .setColor(Color.parseColor("#C5E863"))
                .setContentTitle(currentTitle)
                .setContentText(displayContentText)
                .setSubText(displaySubText)
                .setVisibility(Notification.VISIBILITY_PUBLIC)
                .setCategory(Notification.CATEGORY_TRANSPORT)
                .setOngoing(currentPlaying)
                .setOnlyAlertOnce(true)
                .setShowWhen(false)
                .setContentIntent(contentPi)
                .setDeleteIntent(stopPi)
                .setStyle(mediaStyle)
                .addAction(
                    new Notification.Action.Builder(
                        Icon.createWithResource(
                            this,
                            currentShuffle ? R.drawable.ic_music_shuffle_on : R.drawable.ic_music_shuffle
                        ),
                        currentShuffle ? "Shuffle On" : "Shuffle Off",
                        shufflePi
                    ).build()
                )
                .addAction(
                    new Notification.Action.Builder(
                        Icon.createWithResource(this, R.drawable.ic_music_prev),
                        "Previous",
                        prevPi
                    ).build()
                )
                .addAction(
                    new Notification.Action.Builder(
                        Icon.createWithResource(
                            this,
                            currentPlaying ? R.drawable.ic_music_pause : R.drawable.ic_music_play
                        ),
                        currentPlaying ? "Pause" : "Play",
                        togglePi
                    ).build()
                )
                .addAction(
                    new Notification.Action.Builder(
                        Icon.createWithResource(this, R.drawable.ic_music_next),
                        "Next",
                        nextPi
                    ).build()
                )
                .addAction(
                    new Notification.Action.Builder(
                        Icon.createWithResource(this, R.drawable.ic_music_stop),
                        "Stop",
                        stopPi
                    ).build()
                );

            if (cachedArtworkBitmap != null && !cachedArtworkBitmap.isRecycled()) {
                builder.setLargeIcon(cachedArtworkBitmap);
            }

            return builder.build();
        } catch (Throwable t) {
            Log.w(TAG, "buildNotification error: " + t.getMessage());
            return null;
        }
    }

    private PendingIntent buildServicePi(String action, int requestCode) {
        Intent i = new Intent(this, FlickMusicForegroundService.class);
        i.setAction(action);
        int flags = PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE;
        return PendingIntent.getService(this, requestCode, i, flags);
    }

    private void emitControlAction(String action, double seekSec) {
        try {
            Intent i = new Intent(ACTION_MUSIC_CONTROL);
            i.setPackage(getPackageName());
            i.putExtra("action", action);
            if (seekSec >= 0.0) {
                i.putExtra("seek_sec", seekSec);
            }
            sendBroadcast(i);
        } catch (Throwable ignored) {}
    }

    private void fetchArtworkAsync(final String artUrl) {
        if (artUrl == null || artUrl.isEmpty() || artUrl.equals(cachedArtworkUrl)) {
            return;
        }
        artworkExecutor.execute(() -> {
            HttpURLConnection conn = null;
            try {
                URL url = new URL(artUrl);
                conn = (HttpURLConnection) url.openConnection();
                conn.setConnectTimeout(6000);
                conn.setReadTimeout(6000);
                conn.setInstanceFollowRedirects(true);
                conn.connect();
                if (conn.getResponseCode() < 200 || conn.getResponseCode() >= 400) {
                    return;
                }
                try (InputStream is = conn.getInputStream()) {
                    Bitmap raw = BitmapFactory.decodeStream(is);
                    if (raw == null) return;
                    Bitmap scaled = scaleBitmapForSession(raw, 384);
                    if (scaled != raw) raw.recycle();
                    mainHandler.post(() -> {
                        if (!artUrl.equals(currentArtworkUrl) || !running) {
                            if (scaled != null && !scaled.isRecycled()) scaled.recycle();
                            return;
                        }
                        if (cachedArtworkBitmap != null && cachedArtworkBitmap != scaled && !cachedArtworkBitmap.isRecycled()) {
                            cachedArtworkBitmap.recycle();
                        }
                        cachedArtworkUrl = artUrl;
                        cachedArtworkBitmap = scaled;
                        updateMediaSessionAndNotification(false);
                    });
                }
            } catch (Throwable ignored) {
            } finally {
                if (conn != null) conn.disconnect();
            }
        });
    }

    private static Bitmap scaleBitmapForSession(Bitmap src, int maxEdge) {
        int w = src.getWidth();
        int h = src.getHeight();
        if (w <= 0 || h <= 0 || (w <= maxEdge && h <= maxEdge)) {
            return src;
        }
        float ratio = Math.min((float) maxEdge / w, (float) maxEdge / h);
        int nw = Math.max(1, Math.round(w * ratio));
        int nh = Math.max(1, Math.round(h * ratio));
        return Bitmap.createScaledBitmap(src, nw, nh, true);
    }

    private void shutdownService() {
        running = false;
        currentPlaying = false;
        currentLyric = "";
        try {
            if (mediaSession != null) {
                mediaSession.setActive(false);
            }
        } catch (Throwable ignored) {}
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
                stopForeground(STOP_FOREGROUND_REMOVE);
            } else {
                stopForeground(true);
            }
        } catch (Throwable ignored) {}
        try {
            if (notificationManager != null) {
                notificationManager.cancel(MUSIC_NOTIF_ID);
            }
        } catch (Throwable ignored) {}
        stopSelf();
    }

    @Override
    public void onTaskRemoved(Intent rootIntent) {
        emitControlAction("stop", -1.0);
        shutdownService();
        super.onTaskRemoved(rootIntent);
    }

    @Override
    public void onDestroy() {
        running = false;
        try {
            artworkExecutor.shutdownNow();
        } catch (Throwable ignored) {}
        try {
            if (mediaSession != null) {
                mediaSession.setActive(false);
                mediaSession.release();
                mediaSession = null;
            }
        } catch (Throwable ignored) {}
        if (cachedArtworkBitmap != null && !cachedArtworkBitmap.isRecycled()) {
            cachedArtworkBitmap.recycle();
            cachedArtworkBitmap = null;
        }
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
