import { supabase } from "@/integrations/supabase/client";

export const PINNED_POST_EVENT = "flick:pinned-post-updated";

function getCacheKey(userId: string) {
  return `flick:pinned_post:${userId}`;
}

export function getLocalPinnedPostId(userId: string): string | null {
  if (typeof window === "undefined" || !userId) return null;
  try {
    return localStorage.getItem(getCacheKey(userId)) || null;
  } catch {
    return null;
  }
}

function saveLocalPinnedPostId(userId: string, postId: string | null) {
  if (typeof window === "undefined" || !userId) return;
  try {
    if (postId) {
      localStorage.setItem(getCacheKey(userId), postId);
    } else {
      localStorage.removeItem(getCacheKey(userId));
    }
    window.dispatchEvent(
      new CustomEvent(PINNED_POST_EVENT, { detail: { userId, postId } })
    );
  } catch {
    /* noop */
  }
}

/**
 * Fetch a user's pinned post ID from Supabase user_settings.theme.pinned_post_id.
 */
export async function getPinnedPostId(userId: string): Promise<string | null> {
  if (!userId) return null;
  try {
    const { data, error } = await supabase
      .from("user_settings")
      .select("theme")
      .eq("user_id", userId)
      .maybeSingle();

    if (error || !data) {
      return getLocalPinnedPostId(userId);
    }

    const themeObj = (data.theme as Record<string, unknown>) || {};
    const remotePinned =
      typeof themeObj.pinned_post_id === "string" && themeObj.pinned_post_id.trim()
        ? themeObj.pinned_post_id.trim()
        : null;

    saveLocalPinnedPostId(userId, remotePinned);
    return remotePinned;
  } catch {
    return getLocalPinnedPostId(userId);
  }
}

/**
 * Pin or unpin a single post on the signed-in user's profile.
 * Persists to user_settings.theme.pinned_post_id across devices.
 */
export async function setPinnedPostId(
  userId: string,
  postId: string | null
): Promise<string | null> {
  if (!userId) return null;
  saveLocalPinnedPostId(userId, postId);

  try {
    const { data } = await supabase
      .from("user_settings")
      .select("theme")
      .eq("user_id", userId)
      .maybeSingle();

    const curTheme = (data?.theme as Record<string, unknown>) || {};
    const nextTheme: Record<string, unknown> = { ...curTheme };
    if (postId) {
      nextTheme.pinned_post_id = postId;
    } else {
      delete nextTheme.pinned_post_id;
    }

    await supabase.from("user_settings").upsert({
      user_id: userId,
      theme: nextTheme as never,
      updated_at: new Date().toISOString(),
    });
  } catch (err) {
    console.warn("[setPinnedPostId] Database sync warning:", err);
  }

  return postId;
}
