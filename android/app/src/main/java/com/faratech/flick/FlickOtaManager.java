package com.faratech.flick;

import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import androidx.core.content.FileProvider;
import com.getcapacitor.Bridge;
import com.getcapacitor.plugin.WebView;
import java.io.BufferedInputStream;
import java.io.BufferedOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.MessageDigest;
import java.util.Arrays;
import java.util.HashSet;
import java.util.Locale;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;
import org.json.JSONObject;

/**
 * Self-hosted, SHA-256 verified Over-The-Air (OTA) web bundle manager &
 * in-app HTTPS APK updater for Flick Android.
 *
 * Security & resilience guarantees:
 *  - HTTPS only with strict host allowlist (checked on initial URL and every redirect)
 *  - Mandatory 64-char SHA-256 verification before extracting OTA zips or launching APK installer
 *  - Zip-Slip canonical path traversal protection during OTA extraction
 *  - Automatic boot rollback: if an OTA bundle fails to confirm healthy twice, reverts to APK assets
 *  - Keeps https://localhost origin intact so localStorage, cookies, IndexedDB & auth survive swaps
 */
public final class FlickOtaManager {
    private static final String OTA_PREFS = "flick_ota_prefs";
    private static final String KEY_BINARY_CODE = "installed_binary_code";
    private static final String KEY_ACTIVE_BUILD_ID = "active_build_id";
    private static final String KEY_ACTIVE_VERSION = "active_version";
    private static final String KEY_ACTIVE_PATH = "active_path";
    private static final String KEY_STAGED_BUILD_ID = "staged_build_id";
    private static final String KEY_STAGED_VERSION = "staged_version";
    private static final String KEY_STAGED_PATH = "staged_path";
    private static final String KEY_BAD_BUILD_ID = "bad_build_id";
    private static final String KEY_BOOT_ATTEMPTS = "boot_attempts";
    private static final String KEY_LAST_ERROR = "last_error";

    private static final long MAX_OTA_ZIP_BYTES = 40L * 1024L * 1024L;
    private static final long MAX_EXTRACTED_FILE_BYTES = 25L * 1024L * 1024L;
    private static final int MAX_EXTRACTED_ENTRIES = 2000;
    private static final long MAX_APK_BYTES = 250L * 1024L * 1024L;
    private static final int MAX_REDIRECTS = 5;
    private static final int MAX_BOOT_ATTEMPTS_BEFORE_ROLLBACK = 2;

    private static final Set<String> ALLOWED_HOSTS = new HashSet<>(Arrays.asList(
        "itzflick.vercel.app",
        "github.com",
        "objects.githubusercontent.com",
        "release-assets.githubusercontent.com",
        "lyuwkxfqgknaddmmigek.supabase.co"
    ));

    private static final ExecutorService EXECUTOR = Executors.newSingleThreadExecutor();
    private static final AtomicBoolean OTA_DOWNLOADING = new AtomicBoolean(false);
    private static final AtomicBoolean APK_DOWNLOADING = new AtomicBoolean(false);

    public interface ProgressCallback {
        void onEvent(JSONObject payload);
    }

    private FlickOtaManager() {}

    /**
     * Must be called in MainActivity.onCreate() BEFORE super.onCreate(savedInstanceState)
     * so Capacitor Bridge loads the promoted/healthy OTA bundle (or rolls back) on frame 1.
     */
    public static void prepareBootBundle(Context context) {
        try {
            Context appCtx = context.getApplicationContext();
            SharedPreferences prefs = appCtx.getSharedPreferences(OTA_PREFS, Context.MODE_PRIVATE);
            long currentBinaryCode = getInstalledVersionCode(appCtx);
            long savedBinaryCode = prefs.getLong(KEY_BINARY_CODE, -1L);

            // If a newer native APK binary was installed, drop stale OTA bundles cleanly
            if (savedBinaryCode != currentBinaryCode) {
                clearCapacitorServerPath(appCtx);
                deleteDirSafe(new File(appCtx.getFilesDir(), "flick_ota"));
                prefs.edit()
                    .putLong(KEY_BINARY_CODE, currentBinaryCode)
                    .remove(KEY_ACTIVE_BUILD_ID)
                    .remove(KEY_ACTIVE_VERSION)
                    .remove(KEY_ACTIVE_PATH)
                    .remove(KEY_STAGED_BUILD_ID)
                    .remove(KEY_STAGED_VERSION)
                    .remove(KEY_STAGED_PATH)
                    .remove(KEY_BAD_BUILD_ID)
                    .putInt(KEY_BOOT_ATTEMPTS, 0)
                    .remove(KEY_LAST_ERROR)
                    .commit();
                return;
            }

            // Promote any verified staged OTA bundle before Capacitor reads CAP_SERVER_PATH
            String stagedPath = prefs.getString(KEY_STAGED_PATH, null);
            String stagedBuild = prefs.getString(KEY_STAGED_BUILD_ID, null);
            String stagedVersion = prefs.getString(KEY_STAGED_VERSION, null);
            if (isValidBundleDir(stagedPath) && stagedBuild != null && !stagedBuild.isEmpty()) {
                setCapacitorServerPath(appCtx, stagedPath);
                prefs.edit()
                    .putString(KEY_ACTIVE_PATH, stagedPath)
                    .putString(KEY_ACTIVE_BUILD_ID, stagedBuild)
                    .putString(KEY_ACTIVE_VERSION, stagedVersion != null ? stagedVersion : "")
                    .remove(KEY_STAGED_PATH)
                    .remove(KEY_STAGED_BUILD_ID)
                    .remove(KEY_STAGED_VERSION)
                    .putInt(KEY_BOOT_ATTEMPTS, 1)
                    .remove(KEY_LAST_ERROR)
                    .commit();
                return;
            }

            // Check active OTA bundle health & rollback if it failed to boot twice
            String activePath = prefs.getString(KEY_ACTIVE_PATH, null);
            String activeBuild = prefs.getString(KEY_ACTIVE_BUILD_ID, null);
            if (activePath != null && !activePath.isEmpty()) {
                if (!isValidBundleDir(activePath)) {
                    clearCapacitorServerPath(appCtx);
                    prefs.edit()
                        .remove(KEY_ACTIVE_PATH)
                        .remove(KEY_ACTIVE_BUILD_ID)
                        .remove(KEY_ACTIVE_VERSION)
                        .putInt(KEY_BOOT_ATTEMPTS, 0)
                        .putString(KEY_LAST_ERROR, "OTA bundle missing on disk; reverted to built-in UI.")
                        .commit();
                    return;
                }

                int attempts = prefs.getInt(KEY_BOOT_ATTEMPTS, 0);
                if (attempts >= MAX_BOOT_ATTEMPTS_BEFORE_ROLLBACK) {
                    clearCapacitorServerPath(appCtx);
                    prefs.edit()
                        .putString(KEY_BAD_BUILD_ID, activeBuild != null ? activeBuild : "")
                        .remove(KEY_ACTIVE_PATH)
                        .remove(KEY_ACTIVE_BUILD_ID)
                        .remove(KEY_ACTIVE_VERSION)
                        .putInt(KEY_BOOT_ATTEMPTS, 0)
                        .putString(KEY_LAST_ERROR, "Rolled back unstable OTA bundle to built-in UI.")
                        .commit();
                    return;
                }

                setCapacitorServerPath(appCtx, activePath);
                prefs.edit().putInt(KEY_BOOT_ATTEMPTS, attempts + 1).commit();
            }
        } catch (Throwable ignored) {}
    }

    /**
     * Called by JS shortly after React finishes booting to confirm the active OTA bundle works.
     */
    public static void confirmHealthy(Context context) {
        try {
            Context appCtx = context.getApplicationContext();
            SharedPreferences prefs = appCtx.getSharedPreferences(OTA_PREFS, Context.MODE_PRIVATE);
            prefs.edit().putInt(KEY_BOOT_ATTEMPTS, 0).commit();

            final String activePath = prefs.getString(KEY_ACTIVE_PATH, "");
            final String stagedPath = prefs.getString(KEY_STAGED_PATH, "");
            EXECUTOR.execute(() -> {
                try {
                    File bundlesRoot = new File(appCtx.getFilesDir(), "flick_ota/bundles");
                    File[] children = bundlesRoot.listFiles();
                    if (children != null) {
                        String activeCanon = activePath != null && !activePath.isEmpty() ? new File(activePath).getCanonicalPath() : "";
                        String stagedCanon = stagedPath != null && !stagedPath.isEmpty() ? new File(stagedPath).getCanonicalPath() : "";
                        for (File child : children) {
                            String cPath = child.getCanonicalPath();
                            if (!cPath.equals(activeCanon) && !cPath.equals(stagedCanon)) {
                                deleteDirSafe(child);
                            }
                        }
                    }
                } catch (Throwable ignored) {}
            });
        } catch (Throwable ignored) {}
    }

    public static JSONObject getNativeInfoJson(Context context) {
        JSONObject out = new JSONObject();
        try {
            Context appCtx = context.getApplicationContext();
            SharedPreferences prefs = appCtx.getSharedPreferences(OTA_PREFS, Context.MODE_PRIVATE);
            String activePath = prefs.getString(KEY_ACTIVE_PATH, "");
            boolean usingOta = isValidBundleDir(activePath);
            out.put("available", true);
            out.put("versionCode", getInstalledVersionCode(appCtx));
            out.put("versionName", getInstalledVersionName(appCtx));
            out.put("activeOtaBuildId", usingOta ? prefs.getString(KEY_ACTIVE_BUILD_ID, "") : "");
            out.put("activeOtaVersion", usingOta ? prefs.getString(KEY_ACTIVE_VERSION, "") : "");
            out.put("stagedOtaBuildId", prefs.getString(KEY_STAGED_BUILD_ID, ""));
            out.put("stagedOtaVersion", prefs.getString(KEY_STAGED_VERSION, ""));
            out.put("badOtaBuildId", prefs.getString(KEY_BAD_BUILD_ID, ""));
            out.put("usingOtaBundle", usingOta);
            out.put("canRequestInstalls", canRequestPackageInstalls(appCtx));
            out.put("otaDownloading", OTA_DOWNLOADING.get());
            out.put("apkDownloading", APK_DOWNLOADING.get());
            out.put("lastError", prefs.getString(KEY_LAST_ERROR, ""));
        } catch (Throwable ignored) {}
        return out;
    }

    public static void downloadAndStageOta(
        Context context,
        String rawUrl,
        String expectedSha256,
        String buildId,
        String version,
        ProgressCallback callback
    ) {
        Context appCtx = context.getApplicationContext();
        String safeBuild = sanitizeId(buildId);
        String safeVersion = version != null ? version.trim() : "";
        String normSha = normalizeSha256(expectedSha256);

        if (safeBuild.isEmpty()) {
            emit(callback, "error", 0, 0, 0, buildId, safeVersion, "Missing OTA build ID.");
            return;
        }
        if (normSha == null) {
            emit(callback, "error", 0, 0, 0, safeBuild, safeVersion, "Missing valid SHA-256 checksum for OTA bundle.");
            return;
        }
        if (!isAllowedHttpsUrl(rawUrl)) {
            emit(callback, "error", 0, 0, 0, safeBuild, safeVersion, "Blocked untrusted OTA download URL.");
            return;
        }
        if (!OTA_DOWNLOADING.compareAndSet(false, true)) {
            emit(callback, "busy", 0, 0, 0, safeBuild, safeVersion, "An OTA download is already in progress.");
            return;
        }

        EXECUTOR.execute(() -> {
            File zipFile = null;
            File extractTempDir = null;
            try {
                SharedPreferences prefs = appCtx.getSharedPreferences(OTA_PREFS, Context.MODE_PRIVATE);
                String activeBuild = prefs.getString(KEY_ACTIVE_BUILD_ID, "");
                String activePath = prefs.getString(KEY_ACTIVE_PATH, "");
                if (safeBuild.equals(activeBuild) && isValidBundleDir(activePath)) {
                    emit(callback, "ready", 100, 0, 0, safeBuild, safeVersion, "");
                    return;
                }
                String stagedBuild = prefs.getString(KEY_STAGED_BUILD_ID, "");
                String stagedPath = prefs.getString(KEY_STAGED_PATH, "");
                if (safeBuild.equals(stagedBuild) && isValidBundleDir(stagedPath)) {
                    emit(callback, "ready", 100, 0, 0, safeBuild, safeVersion, "");
                    return;
                }

                File updatesCacheDir = new File(appCtx.getCacheDir(), "updates");
                if (!updatesCacheDir.exists()) updatesCacheDir.mkdirs();
                zipFile = new File(updatesCacheDir, "ota-" + safeBuild + ".zip");

                emit(callback, "downloading", 0, 0, 0, safeBuild, safeVersion, "");
                downloadHttpsFile(rawUrl, zipFile, MAX_OTA_ZIP_BYTES, (pct, downloaded, total) ->
                    emit(callback, "downloading", pct, downloaded, total, safeBuild, safeVersion, "")
                );

                emit(callback, "verifying", 100, zipFile.length(), zipFile.length(), safeBuild, safeVersion, "");
                String actualSha = computeSha256(zipFile);
                if (!normSha.equalsIgnoreCase(actualSha)) {
                    throw new SecurityException("OTA checksum mismatch.");
                }

                emit(callback, "extracting", 100, zipFile.length(), zipFile.length(), safeBuild, safeVersion, "");
                File bundlesRoot = new File(appCtx.getFilesDir(), "flick_ota/bundles");
                if (!bundlesRoot.exists()) bundlesRoot.mkdirs();
                File finalDir = new File(bundlesRoot, safeBuild);
                extractTempDir = new File(bundlesRoot, safeBuild + "_tmp_" + System.currentTimeMillis());
                if (!extractTempDir.mkdirs()) {
                    throw new IOException("Could not create OTA staging directory.");
                }

                unzipSafely(zipFile, extractTempDir);
                if (!isValidBundleDir(extractTempDir.getAbsolutePath())) {
                    throw new IOException("OTA bundle is missing index.html.");
                }

                if (finalDir.exists()) deleteDirSafe(finalDir);
                if (!extractTempDir.renameTo(finalDir)) {
                    throw new IOException("Could not finalize OTA bundle directory.");
                }
                extractTempDir = null;

                prefs.edit()
                    .putString(KEY_STAGED_BUILD_ID, safeBuild)
                    .putString(KEY_STAGED_VERSION, safeVersion)
                    .putString(KEY_STAGED_PATH, finalDir.getAbsolutePath())
                    .remove(KEY_LAST_ERROR)
                    .apply();

                emit(callback, "ready", 100, zipFile.length(), zipFile.length(), safeBuild, safeVersion, "");
            } catch (Throwable err) {
                String msg = err.getMessage() != null ? err.getMessage() : "OTA update failed.";
                try {
                    appCtx.getSharedPreferences(OTA_PREFS, Context.MODE_PRIVATE)
                        .edit().putString(KEY_LAST_ERROR, msg).apply();
                } catch (Throwable ignored) {}
                emit(callback, "error", 0, 0, 0, safeBuild, safeVersion, msg);
            } finally {
                if (zipFile != null && zipFile.exists()) {
                    try { zipFile.delete(); } catch (Throwable ignored) {}
                }
                if (extractTempDir != null && extractTempDir.exists()) {
                    deleteDirSafe(extractTempDir);
                }
                OTA_DOWNLOADING.set(false);
            }
        });
    }

    public static boolean applyStagedOtaNow(Bridge bridge, Context context) {
        try {
            Context appCtx = context.getApplicationContext();
            SharedPreferences prefs = appCtx.getSharedPreferences(OTA_PREFS, Context.MODE_PRIVATE);
            String stagedPath = prefs.getString(KEY_STAGED_PATH, null);
            String stagedBuild = prefs.getString(KEY_STAGED_BUILD_ID, null);
            String stagedVersion = prefs.getString(KEY_STAGED_VERSION, null);
            if (!isValidBundleDir(stagedPath) || stagedBuild == null || stagedBuild.isEmpty()) {
                return false;
            }
            setCapacitorServerPath(appCtx, stagedPath);
            prefs.edit()
                .putString(KEY_ACTIVE_PATH, stagedPath)
                .putString(KEY_ACTIVE_BUILD_ID, stagedBuild)
                .putString(KEY_ACTIVE_VERSION, stagedVersion != null ? stagedVersion : "")
                .remove(KEY_STAGED_PATH)
                .remove(KEY_STAGED_BUILD_ID)
                .remove(KEY_STAGED_VERSION)
                .putInt(KEY_BOOT_ATTEMPTS, 1)
                .remove(KEY_LAST_ERROR)
                .commit();
            if (bridge != null) {
                bridge.setServerBasePath(stagedPath);
            }
            return true;
        } catch (Throwable ignored) {
            return false;
        }
    }

    public static boolean resetToBundledAssets(Bridge bridge, Context context) {
        try {
            Context appCtx = context.getApplicationContext();
            clearCapacitorServerPath(appCtx);
            SharedPreferences prefs = appCtx.getSharedPreferences(OTA_PREFS, Context.MODE_PRIVATE);
            prefs.edit()
                .remove(KEY_ACTIVE_PATH)
                .remove(KEY_ACTIVE_BUILD_ID)
                .remove(KEY_ACTIVE_VERSION)
                .remove(KEY_STAGED_PATH)
                .remove(KEY_STAGED_BUILD_ID)
                .remove(KEY_STAGED_VERSION)
                .putInt(KEY_BOOT_ATTEMPTS, 0)
                .remove(KEY_LAST_ERROR)
                .commit();
            if (bridge != null) {
                bridge.setServerAssetPath(Bridge.DEFAULT_WEB_ASSET_DIR);
            }
            return true;
        } catch (Throwable ignored) {
            return false;
        }
    }

    public static boolean canRequestPackageInstalls(Context context) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            try {
                return context.getPackageManager().canRequestPackageInstalls();
            } catch (Throwable ignored) {
                return false;
            }
        }
        return true;
    }

    public static void openInstallUnknownAppsSettings(Context context) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            try {
                Intent intent = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES);
                intent.setData(Uri.parse("package:" + context.getPackageName()));
                intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                context.startActivity(intent);
            } catch (Throwable ignored) {}
        }
    }

    public static void downloadAndInstallApk(
        Context context,
        String rawUrl,
        String expectedSha256,
        String versionName,
        ProgressCallback callback
    ) {
        Context appCtx = context.getApplicationContext();
        String safeVersion = versionName != null ? versionName.trim() : "";
        String normSha = normalizeSha256(expectedSha256);

        if (normSha == null) {
            emit(callback, "error", 0, 0, 0, "", safeVersion, "Missing valid SHA-256 checksum for APK.");
            return;
        }
        if (!isAllowedHttpsUrl(rawUrl)) {
            emit(callback, "error", 0, 0, 0, "", safeVersion, "Blocked untrusted APK download URL.");
            return;
        }
        if (!canRequestPackageInstalls(appCtx)) {
            emit(callback, "permission_required", 0, 0, 0, "", safeVersion, "Allow 'Install unknown apps' for Flick first.");
            return;
        }
        if (!APK_DOWNLOADING.compareAndSet(false, true)) {
            emit(callback, "busy", 0, 0, 0, "", safeVersion, "An APK download is already in progress.");
            return;
        }

        EXECUTOR.execute(() -> {
            File apkFile = null;
            try {
                File updatesDir = new File(appCtx.getCacheDir(), "updates");
                if (!updatesDir.exists()) updatesDir.mkdirs();
                apkFile = new File(updatesDir, "flick-update.apk");
                if (apkFile.exists()) apkFile.delete();

                emit(callback, "downloading", 0, 0, 0, "", safeVersion, "");
                downloadHttpsFile(rawUrl, apkFile, MAX_APK_BYTES, (pct, downloaded, total) ->
                    emit(callback, "downloading", pct, downloaded, total, "", safeVersion, "")
                );

                emit(callback, "verifying", 100, apkFile.length(), apkFile.length(), "", safeVersion, "");
                String actualSha = computeSha256(apkFile);
                if (!normSha.equalsIgnoreCase(actualSha)) {
                    apkFile.delete();
                    throw new SecurityException("APK checksum verification failed. Download aborted.");
                }

                Uri apkUri = FileProvider.getUriForFile(
                    appCtx,
                    appCtx.getPackageName() + ".fileprovider",
                    apkFile
                );
                Intent installIntent = new Intent(Intent.ACTION_VIEW);
                installIntent.setDataAndType(apkUri, "application/vnd.android.package-archive");
                installIntent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
                appCtx.startActivity(installIntent);

                emit(callback, "installer_launched", 100, apkFile.length(), apkFile.length(), "", safeVersion, "");
            } catch (Throwable err) {
                if (apkFile != null && apkFile.exists() && err instanceof SecurityException) {
                    try { apkFile.delete(); } catch (Throwable ignored) {}
                }
                String msg = err.getMessage() != null ? err.getMessage() : "APK update failed.";
                emit(callback, "error", 0, 0, 0, "", safeVersion, msg);
            } finally {
                APK_DOWNLOADING.set(false);
            }
        });
    }

    private interface ByteProgressListener {
        void onProgress(int percent, long downloaded, long total);
    }

    private static void downloadHttpsFile(
        String rawUrl,
        File destFile,
        long maxBytes,
        ByteProgressListener progress
    ) throws IOException {
        String currentUrl = rawUrl;
        HttpURLConnection conn = null;
        try {
            for (int redirect = 0; redirect <= MAX_REDIRECTS; redirect++) {
                if (!isAllowedHttpsUrl(currentUrl)) {
                    throw new SecurityException("Blocked disallowed download URL or redirect.");
                }
                URL url = new URL(currentUrl);
                conn = (HttpURLConnection) url.openConnection();
                conn.setInstanceFollowRedirects(false);
                conn.setConnectTimeout(15000);
                conn.setReadTimeout(30000);
                conn.setRequestProperty("Accept-Encoding", "identity");
                conn.setRequestProperty("User-Agent", "FlickAndroidUpdater/1.0");
                int code = conn.getResponseCode();
                if (code == HttpURLConnection.HTTP_MOVED_PERM ||
                    code == HttpURLConnection.HTTP_MOVED_TEMP ||
                    code == HttpURLConnection.HTTP_SEE_OTHER ||
                    code == 307 || code == 308) {
                    String location = conn.getHeaderField("Location");
                    conn.disconnect();
                    conn = null;
                    if (location == null || location.trim().isEmpty()) {
                        throw new IOException("Invalid redirect response.");
                    }
                    currentUrl = new URL(url, location).toString();
                    continue;
                }
                if (code != HttpURLConnection.HTTP_OK) {
                    throw new IOException("Server returned HTTP " + code);
                }
                long contentLength = conn.getContentLengthLong();
                if (contentLength > maxBytes) {
                    throw new IOException("Update file exceeds allowed size limit.");
                }

                long downloaded = 0L;
                int lastPct = -1;
                byte[] buffer = new byte[16 * 1024];
                try (InputStream in = new BufferedInputStream(conn.getInputStream());
                     BufferedOutputStream out = new BufferedOutputStream(new FileOutputStream(destFile))) {
                    int n;
                    while ((n = in.read(buffer)) != -1) {
                        downloaded += n;
                        if (downloaded > maxBytes) {
                            throw new IOException("Update file exceeded allowed size limit.");
                        }
                        out.write(buffer, 0, n);
                        if (contentLength > 0) {
                            int pct = (int) Math.min(100L, (downloaded * 100L) / contentLength);
                            if (pct != lastPct) {
                                lastPct = pct;
                                progress.onProgress(pct, downloaded, contentLength);
                            }
                        } else if (lastPct < 0 || downloaded % (256 * 1024) == 0) {
                            lastPct = 0;
                            progress.onProgress(-1, downloaded, -1);
                        }
                    }
                    out.flush();
                }
                return;
            }
            throw new IOException("Too many redirects while downloading update.");
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    private static void unzipSafely(File zipFile, File destDir) throws IOException {
        String canonicalDest = destDir.getCanonicalPath() + File.separator;
        int entryCount = 0;
        long totalExtracted = 0L;
        byte[] buffer = new byte[16 * 1024];
        try (ZipInputStream zis = new ZipInputStream(new BufferedInputStream(new FileInputStream(zipFile)))) {
            ZipEntry entry;
            while ((entry = zis.getNextEntry()) != null) {
                entryCount++;
                if (entryCount > MAX_EXTRACTED_ENTRIES) {
                    throw new SecurityException("OTA archive contains too many entries.");
                }
                String name = entry.getName();
                if (name == null || name.isEmpty() || name.contains("\\")) {
                    throw new SecurityException("Invalid archive entry name.");
                }
                File outFile = new File(destDir, name);
                String canonicalOut = outFile.getCanonicalPath();
                if (!canonicalOut.equals(destDir.getCanonicalPath()) && !canonicalOut.startsWith(canonicalDest)) {
                    throw new SecurityException("Blocked zip path traversal entry.");
                }
                if (entry.isDirectory()) {
                    if (!outFile.exists() && !outFile.mkdirs()) {
                        throw new IOException("Failed to create directory: " + name);
                    }
                } else {
                    File parent = outFile.getParentFile();
                    if (parent != null && !parent.exists() && !parent.mkdirs()) {
                        throw new IOException("Failed to create parent directory for: " + name);
                    }
                    long entryBytes = 0L;
                    try (BufferedOutputStream bos = new BufferedOutputStream(new FileOutputStream(outFile))) {
                        int n;
                        while ((n = zis.read(buffer)) != -1) {
                            entryBytes += n;
                            totalExtracted += n;
                            if (entryBytes > MAX_EXTRACTED_FILE_BYTES || totalExtracted > MAX_OTA_ZIP_BYTES * 3L) {
                                throw new SecurityException("OTA archive exceeded extracted size limit.");
                            }
                            bos.write(buffer, 0, n);
                        }
                        bos.flush();
                    }
                }
                zis.closeEntry();
            }
        }
    }

    private static String computeSha256(File file) throws Exception {
        MessageDigest digest = MessageDigest.getInstance("SHA-256");
        byte[] buffer = new byte[16 * 1024];
        try (InputStream in = new BufferedInputStream(new FileInputStream(file))) {
            int n;
            while ((n = in.read(buffer)) != -1) {
                digest.update(buffer, 0, n);
            }
        }
        byte[] hash = digest.digest();
        StringBuilder sb = new StringBuilder(hash.length * 2);
        for (byte b : hash) {
            sb.append(String.format(Locale.US, "%02x", b));
        }
        return sb.toString();
    }

    private static boolean isAllowedHttpsUrl(String rawUrl) {
        if (rawUrl == null || rawUrl.trim().isEmpty()) return false;
        try {
            URL url = new URL(rawUrl.trim());
            if (!"https".equalsIgnoreCase(url.getProtocol())) return false;
            if (url.getUserInfo() != null && !url.getUserInfo().isEmpty()) return false;
            String host = url.getHost();
            if (host == null) return false;
            return ALLOWED_HOSTS.contains(host.toLowerCase(Locale.US));
        } catch (Throwable ignored) {
            return false;
        }
    }

    private static String normalizeSha256(String raw) {
        if (raw == null) return null;
        String clean = raw.trim().toLowerCase(Locale.US);
        if (clean.length() != 64) return null;
        for (int i = 0; i < clean.length(); i++) {
            char c = clean.charAt(i);
            boolean hex = (c >= '0' && c <= '9') || (c >= 'a' && c <= 'f');
            if (!hex) return null;
        }
        return clean;
    }

    private static String sanitizeId(String raw) {
        if (raw == null) return "";
        return raw.trim().replaceAll("[^a-zA-Z0-9._-]", "");
    }

    private static boolean isValidBundleDir(String path) {
        if (path == null || path.isEmpty()) return false;
        File dir = new File(path);
        File idx = new File(dir, "index.html");
        return dir.isDirectory() && idx.isFile() && idx.length() > 0;
    }

    private static void setCapacitorServerPath(Context context, String path) {
        context.getSharedPreferences(WebView.WEBVIEW_PREFS_NAME, Context.MODE_PRIVATE)
            .edit()
            .putString(WebView.CAP_SERVER_PATH, path)
            .commit();
    }

    private static void clearCapacitorServerPath(Context context) {
        context.getSharedPreferences(WebView.WEBVIEW_PREFS_NAME, Context.MODE_PRIVATE)
            .edit()
            .remove(WebView.CAP_SERVER_PATH)
            .commit();
    }

    private static long getInstalledVersionCode(Context context) {
        try {
            PackageInfo info = context.getPackageManager().getPackageInfo(context.getPackageName(), 0);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                return info.getLongVersionCode();
            }
            return info.versionCode;
        } catch (PackageManager.NameNotFoundException ignored) {
            return 1L;
        }
    }

    private static String getInstalledVersionName(Context context) {
        try {
            PackageInfo info = context.getPackageManager().getPackageInfo(context.getPackageName(), 0);
            return info.versionName != null ? info.versionName : "1.0.0";
        } catch (PackageManager.NameNotFoundException ignored) {
            return "1.0.0";
        }
    }

    private static void deleteDirSafe(File file) {
        if (file == null || !file.exists()) return;
        if (file.isDirectory()) {
            File[] children = file.listFiles();
            if (children != null) {
                for (File child : children) {
                    deleteDirSafe(child);
                }
            }
        }
        try { file.delete(); } catch (Throwable ignored) {}
    }

    private static void emit(
        ProgressCallback callback,
        String stage,
        int percent,
        long downloaded,
        long total,
        String buildId,
        String version,
        String error
    ) {
        if (callback == null) return;
        try {
            JSONObject obj = new JSONObject();
            obj.put("stage", stage);
            obj.put("percent", percent);
            obj.put("downloadedBytes", downloaded);
            obj.put("totalBytes", total);
            obj.put("buildId", buildId != null ? buildId : "");
            obj.put("version", version != null ? version : "");
            obj.put("error", error != null ? error : "");
            callback.onEvent(obj);
        } catch (Throwable ignored) {}
    }
}
