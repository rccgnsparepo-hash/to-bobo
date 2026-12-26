import { useEffect } from "react";
import { startUsageTracking } from "@/lib/usage";
import { ScreenTimeLockout } from "./ScreenTimeLockout";
import { useAuth } from "@/lib/auth";
import { initPresenceTracking } from "@/lib/presence";
import { handleLockScreenQuickReply, markThreadReadFromNotification } from "@/lib/notifications/quickReply";
import { toast } from "sonner";

/**
 * Lightweight global lifecycle host.
 * Real-time notifications, DM broadcasts, typing alerts, and mute sync now run
 * exclusively inside `initRealtimePushEngine()` (single multiplexed channel)
 * so there are zero duplicate alerts, channel crashes, or mute bypasses.
 */
export function SystemLifeCycle() {
  const { user, profile } = useAuth();

  // 1. Continuous Screen Time Tracking (Web, Electron EXE, Capacitor APK)
  useEffect(() => {
    const cleanup = startUsageTracking();
    return cleanup;
  }, []);

  // 2. Realtime Presence Tracking (shared ref-counted singleton channel)
  useEffect(() => {
    if (!user?.id) return;
    return initPresenceTracking(user.id);
  }, [user?.id]);

  // 3. Handle lock-screen Quick Reply & Mark Read notification actions
  useEffect(() => {
    if (!user?.id) return;
    const onQuickReply = async (e: Event) => {
      const detail = (e as CustomEvent<{ recipientId?: string; replyText?: string }>).detail;
      if (!detail?.recipientId || !detail?.replyText?.trim()) return;
      const res = await handleLockScreenQuickReply({
        recipientId: detail.recipientId,
        replyText: detail.replyText,
        actor: {
          id: user.id,
          display_name: profile?.display_name,
          handle: profile?.handle,
          avatar_url: profile?.avatar_url,
        },
      });
      if (res.ok && !res.queued) {
        toast.success("Reply sent");
        window.dispatchEvent(new Event("flick:dm-messages-read"));
      } else if (res.queued) {
        toast.info("Reply queued offline — will send on reconnect");
      } else if (res.error) {
        toast.error(res.error);
      }
    };
    const onMarkRead = (e: Event) => {
      const detail = (e as CustomEvent<{ senderId?: string }>).detail;
      if (!detail?.senderId) return;
      void markThreadReadFromNotification({
        senderId: detail.senderId,
        currentUserId: user.id,
      });
    };
    window.addEventListener("flick:quick-reply", onQuickReply);
    window.addEventListener("flick:mark-read", onMarkRead);
    return () => {
      window.removeEventListener("flick:quick-reply", onQuickReply);
      window.removeEventListener("flick:mark-read", onMarkRead);
    };
  }, [user?.id, profile?.display_name, profile?.handle, profile?.avatar_url]);

  return <ScreenTimeLockout />;
}
