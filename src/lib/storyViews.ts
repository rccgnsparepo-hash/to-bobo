import { supabase } from "@/integrations/supabase/client";
import { notify } from "@/lib/notify";

/**
 * Authoritative Story viewer & reaction tracking module.
 *
 * Guarantees:
 * 1. Authors NEVER count as viewers or reactors on their own stories.
 * 2. Primary persistence uses dedicated `public.story_views` and `public.story_reactions`
 *    tables with DB-enforced uniqueness, owner triggers, and authentic timestamps.
 * 3. Falls back seamlessly to legacy `story_tags` if the new migration has not yet been
 *    applied in Supabase (so live users never break during rollout).
 * 4. Ephemeral broadcast channels are always cleaned up (`supabase.removeChannel`) after send.
 */

export type StoryViewerUser = {
  id: string;
  handle: string;
  display_name: string;
  avatar_url: string | null;
  viewed_at: string;
  reaction?: string | null;
};

export type StoryViewsData = {
  totalCount: number;
  viewers: StoryViewerUser[];
  reactions: Record<string, number>;
};

const STORAGE_KEY_PREFIX = "flick:story_views:";
let hasStoryViewsTable: boolean | null = null;
let hasStoryReactionsTable: boolean | null = null;

function getStorageKey(storyId: string) {
  return `${STORAGE_KEY_PREFIX}${storyId}`;
}

function isMissingTableError(err: { code?: string; message?: string } | null | undefined): boolean {
  if (!err) return false;
  const code = String(err.code || "");
  const msg = String(err.message || "").toLowerCase();
  return code === "42P01" || code === "PGRST205" || msg.includes("does not exist") || msg.includes("could not find the table");
}

function saveLocalCache(storyId: string, data: StoryViewsData): void {
  try {
    localStorage.setItem(getStorageKey(storyId), JSON.stringify(data));
  } catch {
    /* quota full or private browsing */
  }
}

function aggregateReactions(viewers: StoryViewerUser[]): Record<string, number> {
  const reactions: Record<string, number> = {};
  viewers.forEach((v) => {
    if (v.reaction) {
      reactions[v.reaction] = (reactions[v.reaction] || 0) + 1;
    }
  });
  return reactions;
}

/**
 * Filter out invalid entries and ensure author is never counted as a viewer on their own story.
 */
export function sanitizeViewers(
  viewers: StoryViewerUser[],
  authorId?: string,
): StoryViewerUser[] {
  if (!Array.isArray(viewers)) return [];
  const seen = new Set<string>();

  return viewers.filter((v) => {
    if (!v || !v.id || v.id === "u-current" || v.id.startsWith("u-")) return false;
    if (authorId && v.id === authorId) return false;
    if (seen.has(v.id)) return false;
    seen.add(v.id);
    return true;
  });
}

/** One-shot broadcast helper that always cleans up the temporary channel (prevents channel leaks). */
function broadcastStoryEvent(storyId: string, event: string, payload: Record<string, unknown>): void {
  try {
    const ch = supabase.channel(`story-views:${storyId}`);
    let cleaned = false;
    const cleanup = () => {
      if (cleaned) return;
      cleaned = true;
      void supabase.removeChannel(ch);
    };
    const fallbackTimer = window.setTimeout(cleanup, 4000);
    ch.subscribe((status) => {
      if (status === "SUBSCRIBED") {
        void ch
          .send({ type: "broadcast", event, payload })
          .finally(() => {
            window.clearTimeout(fallbackTimer);
            window.setTimeout(cleanup, 250);
          });
      } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT" || status === "CLOSED") {
        window.clearTimeout(fallbackTimer);
        cleanup();
      }
    });
  } catch {
    /* non-fatal realtime hint */
  }
}

export function getStoryViews(
  storyId: string,
  authorId?: string,
  _storyCreatedAt?: string,
): StoryViewsData {
  let localViewers: StoryViewerUser[] = [];
  try {
    const raw = localStorage.getItem(getStorageKey(storyId));
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed?.viewers) && parsed.viewers.length > 0) {
        localViewers = sanitizeViewers(parsed.viewers, authorId);
      }
    }
  } catch {
    /* ignore corrupt cache */
  }

  return {
    totalCount: localViewers.length,
    viewers: localViewers,
    reactions: aggregateReactions(localViewers),
  };
}

/**
 * Fetch authoritative story views & reactions from Supabase for the story owner.
 * Falls back cleanly to `story_tags` only if the new migration is not yet applied.
 */
export async function syncStoryViewsFromRemote(
  storyId: string,
  authorId?: string,
  _storyCreatedAt?: string,
): Promise<StoryViewsData> {
  const cached = getStoryViews(storyId, authorId);
  const viewerMap = new Map<string, StoryViewerUser>();
  for (const v of cached.viewers) viewerMap.set(v.id, v);

  let usedAuthoritativeViews = false;

  // 1. Primary path: public.story_views with authentic viewed_at timestamps
  if (hasStoryViewsTable !== false) {
    try {
      const { data: viewRows, error } = await (supabase as any)
        .from("story_views")
        .select("viewer_id, viewed_at")
        .eq("story_id", storyId)
        .order("viewed_at", { ascending: false });

      if (error) {
        if (isMissingTableError(error)) {
          hasStoryViewsTable = false;
        }
      } else {
        hasStoryViewsTable = true;
        usedAuthoritativeViews = true;
        const rows = (viewRows ?? []) as Array<{ viewer_id: string; viewed_at: string }>;
        const filteredRows = rows.filter((r) => r.viewer_id && (!authorId || r.viewer_id !== authorId));

        // Rebuild viewerMap authoritatively from DB
        viewerMap.clear();
        const ids = Array.from(new Set(filteredRows.map((r) => r.viewer_id)));
        const profMap = new Map<string, { handle: string; display_name: string; avatar_url: string | null }>();
        if (ids.length > 0) {
          const { data: profs } = await supabase
            .from("profiles")
            .select("id, handle, display_name, avatar_url")
            .in("id", ids);
          for (const p of profs ?? []) {
            profMap.set(p.id, {
              handle: p.handle || "user",
              display_name: p.display_name || p.handle || "Flick User",
              avatar_url: p.avatar_url || null,
            });
          }
        }
        for (const r of filteredRows) {
          const p = profMap.get(r.viewer_id);
          viewerMap.set(r.viewer_id, {
            id: r.viewer_id,
            handle: p?.handle || "user",
            display_name: p?.display_name || "Flick User",
            avatar_url: p?.avatar_url || null,
            viewed_at: r.viewed_at,
            reaction: cached.viewers.find((cv) => cv.id === r.viewer_id)?.reaction ?? null,
          });
        }
      }
    } catch {
      /* fall through to legacy fallback */
    }
  }

  // 2. Legacy fallback: public.story_tags (only when story_views table does not exist yet)
  if (!usedAuthoritativeViews) {
    try {
      const { data: tags } = await supabase
        .from("story_tags")
        .select("user_id")
        .eq("story_id", storyId);
      const ids = Array.from(
        new Set(((tags ?? []) as Array<{ user_id: string }>).map((t) => t.user_id).filter((id) => id && id !== authorId)),
      );
      if (ids.length > 0) {
        const { data: profs } = await supabase
          .from("profiles")
          .select("id, handle, display_name, avatar_url")
          .in("id", ids);
        for (const p of profs ?? []) {
          const existing = viewerMap.get(p.id);
          viewerMap.set(p.id, {
            id: p.id,
            handle: p.handle || existing?.handle || "user",
            display_name: p.display_name || existing?.display_name || p.handle || "Flick User",
            avatar_url: p.avatar_url || existing?.avatar_url || null,
            // Preserve previously cached timestamp instead of inventing "Just now"
            viewed_at: existing?.viewed_at || "",
            reaction: existing?.reaction ?? null,
          });
        }
      }
    } catch {
      /* keep local cache */
    }
  }

  // 3. Authoritative reactions merge: public.story_reactions
  if (hasStoryReactionsTable !== false) {
    try {
      const { data: rxRows, error: rxErr } = await (supabase as any)
        .from("story_reactions")
        .select("user_id, emoji, created_at")
        .eq("story_id", storyId);

      if (rxErr) {
        if (isMissingTableError(rxErr)) {
          hasStoryReactionsTable = false;
        }
      } else {
        hasStoryReactionsTable = true;
        // Clear cached reactions first so unlikes from other devices are reflected accurately!
        viewerMap.forEach((v, k) => viewerMap.set(k, { ...v, reaction: null }));
        const rows = (rxRows ?? []) as Array<{ user_id: string; emoji: string; created_at: string }>;
        for (const r of rows) {
          if (!r.user_id || r.user_id === authorId) continue;
          const existing = viewerMap.get(r.user_id);
          if (existing) {
            viewerMap.set(r.user_id, { ...existing, reaction: r.emoji });
          }
        }
      }
    } catch {
      /* keep existing reactions */
    }
  }

  const sanitized = sanitizeViewers(Array.from(viewerMap.values()), authorId).sort((a, b) => {
    const ta = a.viewed_at ? new Date(a.viewed_at).getTime() : 0;
    const tb = b.viewed_at ? new Date(b.viewed_at).getTime() : 0;
    return tb - ta;
  });

  const result: StoryViewsData = {
    totalCount: sanitized.length,
    viewers: sanitized,
    reactions: aggregateReactions(sanitized),
  };
  saveLocalCache(storyId, result);
  return result;
}

/** Check whether the current user has already reacted/liked a story (authoritative DB first). */
export async function getMyStoryReaction(storyId: string, userId: string): Promise<string | null> {
  if (!storyId || !userId) return null;
  if (hasStoryReactionsTable !== false) {
    try {
      const { data, error } = await (supabase as any)
        .from("story_reactions")
        .select("emoji")
        .eq("story_id", storyId)
        .eq("user_id", userId)
        .maybeSingle();
      if (!error) {
        hasStoryReactionsTable = true;
        return (data as { emoji?: string } | null)?.emoji ?? null;
      }
      if (isMissingTableError(error)) hasStoryReactionsTable = false;
    } catch {
      /* fall through */
    }
  }
  const cached = getStoryViews(storyId);
  return cached.viewers.find((v) => v.id === userId)?.reaction ?? null;
}

/**
 * Record a story view (author self-views are strictly rejected client-side and in DB trigger/RLS).
 */
export async function recordStoryView(
  storyId: string,
  user: { id: string; handle: string; display_name: string; avatar_url: string | null },
  authorId?: string,
  _storyCreatedAt?: string,
): Promise<StoryViewsData> {
  if (!storyId || !user?.id || user.id === "u-current" || user.id.startsWith("u-")) {
    return getStoryViews(storyId, authorId);
  }
  if (authorId && user.id === authorId) {
    return getStoryViews(storyId, authorId);
  }

  const viewedAt = new Date().toISOString();
  const current = getStoryViews(storyId, authorId);
  const existingIdx = current.viewers.findIndex((v) => v.id === user.id);

  let updatedViewers: StoryViewerUser[];
  if (existingIdx >= 0) {
    updatedViewers = current.viewers.map((v, i) =>
      i === existingIdx ? { ...v, viewed_at: v.viewed_at || viewedAt } : v,
    );
  } else {
    updatedViewers = [
      {
        id: user.id,
        handle: user.handle,
        display_name: user.display_name,
        avatar_url: user.avatar_url,
        viewed_at: viewedAt,
        reaction: null,
      },
      ...current.viewers,
    ];
  }

  const sanitized = sanitizeViewers(updatedViewers, authorId);
  const updated: StoryViewsData = {
    totalCount: sanitized.length,
    viewers: sanitized,
    reactions: aggregateReactions(sanitized),
  };
  saveLocalCache(storyId, updated);

  // Persist to authoritative story_views table (falls back to story_tags if unmigrated)
  let persistedPrimary = false;
  if (hasStoryViewsTable !== false && authorId) {
    try {
      const { error } = await (supabase as any)
        .from("story_views")
        .upsert(
          { story_id: storyId, viewer_id: user.id, owner_id: authorId, viewed_at: viewedAt },
          { onConflict: "story_id,viewer_id", ignoreDuplicates: true },
        );
      if (!error) {
        hasStoryViewsTable = true;
        persistedPrimary = true;
      } else if (isMissingTableError(error)) {
        hasStoryViewsTable = false;
      }
    } catch {
      /* fall through */
    }
  }

  if (!persistedPrimary) {
    try {
      await supabase.from("story_tags").insert({ story_id: storyId, user_id: user.id });
    } catch {
      /* already viewed or RLS rejected */
    }
  }

  broadcastStoryEvent(storyId, "story_viewed", {
    storyId,
    viewer: {
      id: user.id,
      handle: user.handle,
      display_name: user.display_name,
      avatar_url: user.avatar_url,
      viewed_at: viewedAt,
    },
  });

  return updated;
}

/**
 * Add or toggle a reaction on a story. If `toggleOff` is true and the user already reacted
 * with the same emoji, the reaction is cleanly removed from both DB and cache.
 */
export async function toggleStoryReaction(
  storyId: string,
  user: { id: string; handle: string; display_name: string; avatar_url: string | null },
  emoji: string,
  authorId?: string,
  options?: { toggleOffIfSame?: boolean },
): Promise<{ data: StoryViewsData; activeEmoji: string | null }> {
  const current = getStoryViews(storyId, authorId);
  if (!storyId || !user?.id || user.id === "u-current" || user.id.startsWith("u-")) {
    return { data: current, activeEmoji: null };
  }
  if (authorId && user.id === authorId) {
    return { data: current, activeEmoji: null };
  }

  const existing = current.viewers.find((v) => v.id === user.id);
  const shouldRemove = Boolean(options?.toggleOffIfSame && existing?.reaction === emoji);
  const nextEmoji = shouldRemove ? null : emoji;
  const nowIso = new Date().toISOString();

  let updatedViewers: StoryViewerUser[];
  if (existing) {
    updatedViewers = current.viewers.map((v) =>
      v.id === user.id ? { ...v, reaction: nextEmoji } : v,
    );
  } else {
    updatedViewers = [
      {
        id: user.id,
        handle: user.handle,
        display_name: user.display_name,
        avatar_url: user.avatar_url,
        viewed_at: nowIso,
        reaction: nextEmoji,
      },
      ...current.viewers,
    ];
  }

  const sanitized = sanitizeViewers(updatedViewers, authorId);
  const updated: StoryViewsData = {
    totalCount: sanitized.length,
    viewers: sanitized,
    reactions: aggregateReactions(sanitized),
  };
  saveLocalCache(storyId, updated);

  // Persist to authoritative story_reactions table
  if (hasStoryReactionsTable !== false && authorId) {
    try {
      if (nextEmoji === null) {
        const { error } = await (supabase as any)
          .from("story_reactions")
          .delete()
          .eq("story_id", storyId)
          .eq("user_id", user.id);
        if (!error) hasStoryReactionsTable = true;
        else if (isMissingTableError(error)) hasStoryReactionsTable = false;
      } else {
        const { error } = await (supabase as any)
          .from("story_reactions")
          .upsert(
            {
              story_id: storyId,
              user_id: user.id,
              owner_id: authorId,
              emoji: nextEmoji,
              updated_at: nowIso,
            },
            { onConflict: "story_id,user_id" },
          );
        if (!error) hasStoryReactionsTable = true;
        else if (isMissingTableError(error)) hasStoryReactionsTable = false;
      }
    } catch {
      /* non-fatal */
    }
  }

  broadcastStoryEvent(storyId, "story_reacted", {
    storyId,
    viewerId: user.id,
    emoji: nextEmoji,
    viewer: {
      id: user.id,
      handle: user.handle,
      display_name: user.display_name,
      avatar_url: user.avatar_url,
      viewed_at: existing?.viewed_at || nowIso,
      reaction: nextEmoji,
    },
  });

  if (nextEmoji && authorId && authorId !== user.id) {
    void notify({
      kind: "reaction",
      title: `${user.display_name || user.handle} reacted ${nextEmoji} to your story`,
      message: `Story reaction`,
      actor: {
        id: user.id,
        handle: user.handle,
        display_name: user.display_name,
        avatar_url: user.avatar_url,
      },
      data: { story_id: storyId, reaction: nextEmoji },
      recipients: [authorId],
      url: `/?story=${encodeURIComponent(storyId)}`,
      dedupe_id: `story-rx:${storyId}:${user.id}:${nextEmoji}`,
    });
  }

  return { data: updated, activeEmoji: nextEmoji };
}

/** Backwards-compatible wrapper used by StoryViewer quick emoji bar. */
export async function addStoryReaction(
  storyId: string,
  user: { id: string; handle: string; display_name: string; avatar_url: string | null },
  emoji: string,
  authorId?: string,
): Promise<StoryViewsData> {
  const { data } = await toggleStoryReaction(storyId, user, emoji, authorId, {
    toggleOffIfSame: false,
  });
  return data;
}

/**
 * Listen for real-time story views and reactions on a story channel.
 * Returns a cleanup callback that cleanly removes the Supabase channel.
 */
export function listenStoryViews(
  storyId: string,
  onUpdate: (data: StoryViewsData) => void,
  authorId?: string,
  _storyCreatedAt?: string,
): () => void {
  const ch = supabase
    .channel(`story-views-listen:${storyId}:${Math.random().toString(36).slice(2, 8)}`)
    .on("broadcast", { event: "story_viewed" }, (evt) => {
      const payload = evt.payload as { storyId?: string; viewer?: StoryViewerUser };
      if (!payload?.viewer?.id || payload.storyId !== storyId) return;
      if (authorId && payload.viewer.id === authorId) return;
      const cur = getStoryViews(storyId, authorId);
      const exists = cur.viewers.some((v) => v.id === payload.viewer!.id);
      const viewers = exists
        ? cur.viewers
        : sanitizeViewers([payload.viewer, ...cur.viewers], authorId);
      const updated: StoryViewsData = {
        totalCount: viewers.length,
        viewers,
        reactions: aggregateReactions(viewers),
      };
      saveLocalCache(storyId, updated);
      onUpdate(updated);
    })
    .on("broadcast", { event: "story_reacted" }, (evt) => {
      const payload = evt.payload as {
        storyId?: string;
        viewerId?: string;
        emoji?: string | null;
        viewer?: StoryViewerUser;
      };
      if (!payload?.viewerId || payload.storyId !== storyId) return;
      if (authorId && payload.viewerId === authorId) return;
      const cur = getStoryViews(storyId, authorId);
      const exists = cur.viewers.some((v) => v.id === payload.viewerId);
      const nextViewers = exists
        ? cur.viewers.map((v) =>
            v.id === payload.viewerId ? { ...v, reaction: payload.emoji ?? null } : v,
          )
        : payload.viewer
          ? sanitizeViewers([{ ...payload.viewer, reaction: payload.emoji ?? null }, ...cur.viewers], authorId)
          : cur.viewers;
      const updated: StoryViewsData = {
        totalCount: nextViewers.length,
        viewers: nextViewers,
        reactions: aggregateReactions(nextViewers),
      };
      saveLocalCache(storyId, updated);
      onUpdate(updated);
    })
    .subscribe();

  return () => {
    void supabase.removeChannel(ch);
  };
}
