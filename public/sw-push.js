// Native Web Push & Notification Service Worker for Flick
// Handles background push events, rich notification display, action buttons, and click deep-linking.

self.addEventListener("install", () => {
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener("push", (event) => {
  if (!event.data) return;

  let payload = {};
  try {
    payload = event.data.json();
  } catch {
    payload = { title: "Flick", body: event.data.text() };
  }

  // Strictly ignore any typing notifications
  if (
    payload.kind === "typing" ||
    (typeof payload.title === "string" && payload.title.includes("is typing")) ||
    (typeof payload.body === "string" && payload.body.includes("is typing"))
  ) {
    return;
  }

  const title = payload.title || payload.headings?.en || "Flick";
  const body = payload.body || payload.message || payload.contents?.en || "New activity on Flick";
  const targetUrl =
    payload.url ||
    payload.launchUrl ||
    payload.data?.deepLink ||
    payload.data?.url ||
    "/";

  const options = {
    body,
    icon: payload.icon || "/icon-192.png",
    badge: payload.badge || "/icon-192.png",
    tag: payload.tag || payload.dedupe_id || `flick-${Date.now()}`,
    renotify: Boolean(payload.renotify ?? true),
    silent: Boolean(payload.silent ?? false),
    vibrate: payload.silent ? undefined : [100, 50, 100],
    timestamp: Date.now(),
    data: {
      url: targetUrl,
      ...payload.data,
    },
    actions: [
      { action: "open", title: "Open" },
      { action: "dismiss", title: "Dismiss" },
    ],
  };

  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  if (event.action === "dismiss") return;

  const targetUrl =
    event.notification.data?.url ||
    event.notification.data?.deepLink ||
    "/";

  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(async (clientList) => {
      for (const client of clientList) {
        if ("focus" in client) {
          try {
            client.postMessage({ type: "FLICK_PUSH_NAVIGATE", url: targetUrl });
          } catch {
            /* ignore */
          }
          if ("navigate" in client && targetUrl.startsWith("/")) {
            try {
              await client.navigate(new URL(targetUrl, self.location.origin).toString());
            } catch {
              /* ignore */
            }
          }
          return client.focus();
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl);
      }
    })
  );
});

self.addEventListener("message", (event) => {
  if (!event.data) return;
  if (event.data.type === "SHOW_NOTIFICATION") {
    const { title, options } = event.data;
    event.waitUntil(
      self.registration.showNotification(title || "Flick", {
        icon: "/icon-192.png",
        badge: "/icon-192.png",
        ...(options || {}),
      })
    );
  }
});
