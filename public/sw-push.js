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

  const kindRaw = String(payload.kind || payload.data?.kind || payload.data?.type || "").toLowerCase();
  const titleRaw = typeof payload.title === "string" ? payload.title.toLowerCase() : "";
  const isTypingPush =
    kindRaw === "typing" ||
    kindRaw === "typing_start" ||
    kindRaw === "typing_stop" ||
    kindRaw === "typing_sent" ||
    titleRaw.includes("was typing") ||
    titleRaw.includes("is typing") ||
    titleRaw.includes("stopped typing");

  // Permanently drop all typing push notifications.
  if (isTypingPush) {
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

  const kind = kindRaw;
  const isMessagePush =
    kind === "message" ||
    kind === "dm" ||
    kind === "group_message" ||
    (typeof targetUrl === "string" && targetUrl.startsWith("/messages/"));

  const senderId = payload.data?.senderId || payload.data?.actorId || "";
  const tag = payload.tag || payload.dedupe_id || (isMessagePush && senderId ? `dm-${senderId}` : `flick-${Date.now()}`);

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
