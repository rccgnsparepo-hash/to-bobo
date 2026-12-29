// Official OneSignal Web SDK v16 Service Worker for Flick (isolated scope: /push/onesignal/).
// Keeping OneSignal under /push/onesignal/ prevents Workbox (/sw.js at scope "/")
// from overwriting OneSignal's service worker and breaking browser push notifications.
try {
  importScripts("https://cdn.onesignal.com/sdks/web/v16/OneSignalSDK.sw.js");
} catch (e) {
  console.warn("[onesignal-sw] CDN import failed or offline:", e);
}
