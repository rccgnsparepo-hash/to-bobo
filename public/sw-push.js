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

  const isTypingPush =
    payload.kind === "typing" ||
    payload.data?.kind === "typing" ||
    (typeof payload.title === "string" && payload.title.includes("is typing"));

  // Drop late typing notifications older than 15 seconds so they never arrive out of context
  if (isTypingPush) {
    const createdAt = Number(payload.data?.created_at || payload.created_at || 0);
    if (createdAt > 0 && Date.now() - createdAt > 15000) {
      return;
    }
  }

  const title = payload.title || payload.headings?.en || "Flick";
  const body = payload.body || payload.message || payload.contents?.en || "New activity on Flick";
  const targetUrl =
    payload.url ||
    payload.launchUrl ||
    payload.data?.deepLink ||
    payload.data?.url ||
    "/";

  const kind = String(payload.kind || payload.data?.kind || "").toLowerCase();
  const isMessagePush =
    !isTypingPush &&
    (kind === "message" ||
      kind === "dm" ||
      (typeof targetUrl === "string" && targetUrl.startsWith("/messages/")));

  const senderId = payload.data?.senderId || payload.data?.actorId || "";
  const tag = isTypingPush
    ? `typing-${senderId || "peer"}`
    : payload.tag || payload.dedupe_id || `flick-${Date.now()}`;

  const actions = isMessagePush
    ? [
        {
          action: "reply",
          type: "text",
          title: "Reply",
          placeholder: "Reply on Flick…",
        },
        { action: "mark_read", title: "Mark read" },
      ]
    : [
        { action: "open", title: "Open" },
        { action: "dismiss", title: "Dismiss" },
      ];

  const options = {
    body,
    icon: payload.icon || "/icon-192.png",
    badge: payload.badge || "/icon-192.png",
    tag,
    renotify: isTypingPush ? false : Boolean(payload.renotify ?? true),
    silent: isTypingPush ? true : Boolean(payload.silent ?? false),
    vibrate: isTypingPush || payload.silent ? undefined : [100, 50, 100],
    timestamp: Date.now(),
    data: {
      url: targetUrl,
      senderId,
      kind,
      ...payload.data,
    },
    actions,
  };

  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  if (event.action === "dismiss") return;

  const data = event.notification.data || {};
  const targetUrl = data.url || data.deepLink || "/";
  const senderIdFromUrl =
    typeof targetUrl === "string" && targetUrl.startsWith("/messages/")
      ? targetUrl.split("/")[2]?.split("?")[0] || ""
      : "";
  const recipientId = data.senderId || data.actorId || senderIdFromUrl;
  const replyText = typeof event.reply === "string" ? event.reply.trim() : "";

  if (event.action === "reply" && replyText && recipientId) {
    event.waitUntil(
      self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((clientList) => {
        if (clientList.length > 0) {
          clientList[0].postMessage({
            type: "FLICK_QUICK_REPLY",
            recipientId,
            replyText,
            url: targetUrl,
          });
          return;
        }
        const qs = new URLSearchParams({ quickReply: replyText }).toString();
        const urlWithReply = targetUrl.includes("?") ? `${targetUrl}&${qs}` : `${targetUrl}?${qs}`;
        if (self.clients.openWindow) {
          return self.clients.openWindow(urlWithReply);
        }
      })
    );
    return;
  }

  if (event.action === "mark_read" && recipientId) {
    event.waitUntil(
      self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((clientList) => {
        for (const client of clientList) {
          try {
            client.postMessage({ type: "FLICK_MARK_READ", senderId: recipientId });
          } catch {
            /* ignore */
          }
        }
      })
    );
    return;
  }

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
