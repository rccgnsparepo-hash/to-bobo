import { supabase } from "@/integrations/supabase/client";

/**
 * Automatic Notification Read Synchronisation bridge.
 *
 * When a user opens a conversation, group chat, story, or marks an inbox alert read
 * inside Flick, this helper:
 *  1. Dismisses ONLY the matching active OS notification(s) on Android via `FlickAndroid`.
 *  2. Marks the corresponding Supabase `notifications` rows read (`read_at = now`).
 *  3. Dispatches `flick:notifications-updated` so badges/inbox update instantly across views.
 */

interface FlickAndroidNotifBridge {
  dismissNotificationsForConversation?: (conversationId: string) => void;
  dismissNotificationForStory?: (storyId: string) => void;
  dismissNotificationByEventId?: (eventId: string) => void;
}

function getBridge(): FlickAndroidNotifBridge | null {
  try {
    const win = globalThis as unknown as { FlickAndroid?: FlickAndroidNotifBridge };
    return win.FlickAndroid ?? null;
  } catch {
    return null;
  }
}

function notifyInboxUpdated(): void {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event("flick:notifications-updated"));
  }
}

export async function syncReadConversation(peerId: string, currentUserId?: string): Promise<void> {
  if (!peerId) return;
  try {
    getBridge()?.dismissNotificationsForConversation?.(peerId);
  } catch {
    /* ignore */
  }
  if (!currentUserId) return;
  const now = new Date().toISOString();
  try {
    await supabase
      .from("notifications")
      .update({ read_at: now })
      .eq("user_id", currentUserId)
      .is("read_at", null)
      .eq("kind", "message")
      .eq("actor_id", peerId);
    notifyInboxUpdated();
  } catch {
    /* non-fatal */
  }
}

export async function syncReadGroup(groupId: string, currentUserId?: string): Promise<void> {
  if (!groupId) return;
  try {
    getBridge()?.dismissNotificationsForConversation?.(groupId);
  } catch {
    /* ignore */
  }
  if (!currentUserId) return;
  const now = new Date().toISOString();
  try {
    await supabase
      .from("notifications")
      .update({ read_at: now })
      .eq("user_id", currentUserId)
      .is("read_at", null)
      .ilike("url", `/messages/group/${groupId}%`);
    notifyInboxUpdated();
  } catch {
    /* non-fatal */
  }
}

export async function syncReadStory(storyId: string, currentUserId?: string): Promise<void> {
  if (!storyId) return;
  try {
    getBridge()?.dismissNotificationForStory?.(storyId);
  } catch {
    /* ignore */
  }
  if (!currentUserId) return;
  const now = new Date().toISOString();
  try {
    await supabase
      .from("notifications")
      .update({ read_at: now })
      .eq("user_id", currentUserId)
      .is("read_at", null)
      .ilike("url", `%story=${storyId}%`);
    notifyInboxUpdated();
  } catch {
    /* non-fatal */
  }
}

export function dismissNativeNotificationForEvent(eventId: string | null | undefined): void {
  if (!eventId) return;
  try {
    getBridge()?.dismissNotificationByEventId?.(eventId);
  } catch {
    /* ignore */
  }
}

export function dismissNativeNotificationForUrl(url: string | null | undefined): void {
  if (!url) return;
  const bridge = getBridge();
  if (!bridge) return;
  try {
    const dmMatch = url.match(/^\/messages\/(?!group\/)([^/?#]+)/);
    if (dmMatch?.[1]) {
      bridge.dismissNotificationsForConversation?.(decodeURIComponent(dmMatch[1]));
      return;
    }
    const grpMatch = url.match(/^\/messages\/group\/([^/?#]+)/);
    if (grpMatch?.[1]) {
      bridge.dismissNotificationsForConversation?.(decodeURIComponent(grpMatch[1]));
      return;
    }
    const storyMatch = url.match(/[?&]story=([^&#]+)/);
    if (storyMatch?.[1]) {
      bridge.dismissNotificationForStory?.(decodeURIComponent(storyMatch[1]));
    }
  } catch {
    /* ignore */
  }
}
