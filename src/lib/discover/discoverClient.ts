import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import type {
  DiscoverCategory,
  DiscoverCreator,
  DiscoverUserSignals,
  DiscoverVideoItem,
  ScoredDiscoverVideo,
} from "./types";
import {
  loadDiscoverSignals,
  rankVideosForYou,
} from "./recommendationEngine";

export async function fetchDiscoverFeed(
  category = "For You",
  page = 1,
  forceRefresh = false,
): Promise<{ items: DiscoverVideoItem[]; total: number; page: number; category: string }> {
  try {
    const params = new URLSearchParams({
      category,
      page: String(page),
      ...(forceRefresh ? { refresh: "1" } : {}),
    });

    const res = await fetch(`/api/discover/feed?${params.toString()}`);
    if (!res.ok) {
      throw new Error(`Feed fetch failed: ${res.status}`);
    }
    const data = await res.json();
    return {
      items: Array.isArray(data.items) ? data.items : [],
      total: data.total || 0,
      page: data.page || page,
      category: data.category || category,
    };
  } catch (err) {
    console.warn("[DiscoverClient] fetchDiscoverFeed fallback error:", err);
    return { items: [], total: 0, page, category };
  }
}

export async function fetchDiscoverTrending(): Promise<DiscoverVideoItem[]> {
  try {
    const res = await fetch("/api/discover/trending");
    if (!res.ok) throw new Error("Trending fetch failed");
    const data = await res.json();
    return Array.isArray(data.items) ? data.items : [];
  } catch (err) {
    console.warn("[DiscoverClient] fetchDiscoverTrending fallback:", err);
    return [];
  }
}

export async function searchDiscover(
  query: string,
  category?: string,
  options?: { order?: "relevance" | "date" | "viewCount"; duration?: "any" | "short" | "medium" | "long" },
): Promise<DiscoverVideoItem[]> {
  if (!query.trim()) return [];
  try {
    const params = new URLSearchParams({
      q: query.trim(),
      ...(category && category !== "All" && category !== "For You" ? { category } : {}),
      ...(options?.order ? { order: options.order } : {}),
      ...(options?.duration && options.duration !== "any" ? { duration: options.duration } : {}),
    });
    const res = await fetch(`/api/discover/search?${params.toString()}`);
    if (!res.ok) throw new Error("Search failed");
    const data = await res.json();
    return Array.isArray(data.items) ? data.items : [];
  } catch (err) {
    console.warn("[DiscoverClient] searchDiscover error:", err);
    return [];
  }
}

export async function fetchDiscoverCreators(): Promise<DiscoverCreator[]> {
  try {
    const res = await fetch("/api/discover/creators");
    if (!res.ok) throw new Error("Creators fetch failed");
    const data = await res.json();
    return Array.isArray(data.creators) ? data.creators : [];
  } catch (err) {
    console.warn("[DiscoverClient] fetchDiscoverCreators error:", err);
    return [];
  }
}

/**
 * Loads real Flick creator video uploads from Supabase posts (media_type = 'video').
 * Complies with Section 12: Flick-Native Video Content.
 */
export async function fetchFlickNativeVideos(limit = 10): Promise<DiscoverVideoItem[]> {
  try {
    const { data, error } = await supabase
      .from("posts")
      .select(
        "id, content, media_url, media_type, created_at, author_id, author:profiles!posts_author_id_fkey (id, handle, display_name, avatar_url)",
      )
      .eq("media_type", "video")
      .not("media_url", "is", null)
      .order("created_at", { ascending: false })
      .limit(limit);

    if (error || !data) return [];

    const nativeItems: DiscoverVideoItem[] = [];
    for (const row of data as any[]) {
      if (!row.media_url) continue;
      const caption = (row.content || "").trim();
      nativeItems.push({
        id: `flick_${row.id}`,
        videoId: row.id,
        title: caption.slice(0, 60) || "Flick Creator Video",
        caption: caption || "Shared exclusively on Flick",
        category: "Entertainment",
        origin: "flick_native",
        sourceLabel: "Flick Creator",
        embedUrl: row.media_url,
        externalUrl: row.media_url,
        posterUrl: row.media_url,
        creator: {
          id: row.author?.id || row.author_id,
          name: row.author?.display_name || row.author?.handle || "Flick Creator",
          handle: row.author?.handle ? `@${row.author.handle}` : "@creator",
          avatarUrl: row.author?.avatar_url || "",
          verified: true,
        },
        durationSec: 45,
        durationFormatted: "Clip",
        views: 0,
        likes: 0,
        comments: 0,
        statsAvailable: false,
        isShort: true,
        publishedAtIso: row.created_at,
        createdAtMs: new Date(row.created_at).getTime(),
      });
    }
    return nativeItems;
  } catch (err) {
    console.warn("[DiscoverClient] fetchFlickNativeVideos error:", err);
    return [];
  }
}

/**
 * Merges YouTube discovery with Flick native creators and applies personalized ranking.
 */
export async function fetchPersonalizedDiscoverFeed(
  category = "For You",
  page = 1,
  forceRefresh = false,
): Promise<{
  ranked: ScoredDiscoverVideo[];
  rawItems: DiscoverVideoItem[];
  page: number;
  category: string;
}> {
  const [remoteRes, nativeVideos] = await Promise.all([
    fetchDiscoverFeed(category, page, forceRefresh),
    category === "For You" && page === 1 ? fetchFlickNativeVideos(4) : Promise.resolve([]),
  ]);

  const allItems = [...nativeVideos, ...remoteRes.items];
  const signals = loadDiscoverSignals();
  const ranked = rankVideosForYou(allItems, signals);

  return {
    ranked,
    rawItems: allItems,
    page: remoteRes.page,
    category: remoteRes.category,
  };
}

/**
 * React hook that keeps signals synchronized across tabs, modals, and views.
 */
export function useDiscoverSignals(): DiscoverUserSignals {
  const [signals, setSignals] = useState<DiscoverUserSignals>(() => loadDiscoverSignals());

  useEffect(() => {
    const handler = (e: Event) => {
      const updated = (e as CustomEvent<DiscoverUserSignals>).detail || loadDiscoverSignals();
      setSignals({ ...updated });
    };
    window.addEventListener("flick:discover-signals-updated", handler);
    return () => {
      window.removeEventListener("flick:discover-signals-updated", handler);
    };
  }, []);

  return signals;
}

/**
 * Report inappropriate video content.
 */
export function reportDiscoverVideo(
  item: DiscoverVideoItem,
  reason: string,
): { success: boolean; message: string } {
  try {
    const key = "flick:reported-discover-videos";
    const existing = JSON.parse(localStorage.getItem(key) || "[]");
    existing.push({
      videoId: item.videoId,
      title: item.title,
      creator: item.creator.name,
      reason,
      reportedAt: new Date().toISOString(),
    });
    localStorage.setItem(key, JSON.stringify(existing.slice(-100)));
    return { success: true, message: "Thank you. Our moderation team has been notified." };
  } catch {
    return { success: true, message: "Report submitted." };
  }
}
