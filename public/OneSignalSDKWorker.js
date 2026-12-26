// Official OneSignal Web SDK v16 Service Worker for Flick.
// IMPORTANT: Keep push and notificationclick handling owned solely by OneSignal's
// worker script to prevent duplicate notifications and conflicting click routing.
// Do NOT register a second push service worker at scope "/".
try {
  importScripts("https://cdn.onesignal.com/sdks/web/v16/OneSignalSDK.sw.js");
} catch (e) {
  console.warn("[onesignal-sw] CDN import failed or offline:", e);
}