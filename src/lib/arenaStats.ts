import { supabase } from "@/integrations/supabase/client";
import type { Json } from "@/integrations/supabase/types";

export interface ArenaStats {
  totalPoints: number;
  bestMindScore: number;
  gamesPlayed: number;
  wins: number;
  losses: number;
  draws: number;
  correctAnswers: number;
  totalQuestions: number;
  lastScore: number;
  bestDuelTaps: number;
  updatedAt: string;
}

export interface ArenaLeaderboardEntry {
  id: string;
  handle: string;
  display_name: string;
  avatar_url: string | null;
  bio: string | null;
  rank: number;
  totalPoints: number;
  bestMindScore: number;
  gamesPlayed: number;
  wins: number;
  losses: number;
  bestDuelTaps: number;
  accuracy: number;
  isCurrentUser: boolean;
}

const STORAGE_KEY_PREFIX = "flick:arena_stats:";

export const DEFAULT_ARENA_STATS: ArenaStats = {
  totalPoints: 0,
  bestMindScore: 0,
  gamesPlayed: 0,
  wins: 0,
  losses: 0,
  draws: 0,
  correctAnswers: 0,
  totalQuestions: 0,
  lastScore: 0,
  bestDuelTaps: 0,
  updatedAt: "",
};

function sanitizeStats(raw: unknown): ArenaStats {
  if (!raw || typeof raw !== "object") return { ...DEFAULT_ARENA_STATS };
  const r = raw as Record<string, unknown>;
  const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? Math.floor(v) : 0);
  return {
    totalPoints: num(r.totalPoints),
    bestMindScore: num(r.bestMindScore),
    gamesPlayed: num(r.gamesPlayed),
    wins: num(r.wins),
    losses: num(r.losses),
    draws: num(r.draws),
    correctAnswers: num(r.correctAnswers),
    totalQuestions: num(r.totalQuestions),
    lastScore: num(r.lastScore),
    bestDuelTaps: num(r.bestDuelTaps),
    updatedAt: typeof r.updatedAt === "string" ? r.updatedAt : "",
  };
}

export function getCachedArenaStats(userId?: string | null): ArenaStats {
  if (!userId) return { ...DEFAULT_ARENA_STATS };
  try {
    const raw = localStorage.getItem(`${STORAGE_KEY_PREFIX}${userId}`);
    if (raw) return sanitizeStats(JSON.parse(raw));
    const legacyBest = parseInt(localStorage.getItem("flick:mind_arena_best") || "0", 10);
    const legacyDuel = parseInt(localStorage.getItem("flick:duel_pb") || "0", 10);
    if (legacyBest > 0 || legacyDuel > 0) {
      return {
        ...DEFAULT_ARENA_STATS,
        bestMindScore: Number.isFinite(legacyBest) ? legacyBest : 0,
        totalPoints: Number.isFinite(legacyBest) ? legacyBest : 0,
        bestDuelTaps: Number.isFinite(legacyDuel) ? legacyDuel : 0,
      };
    }
  } catch {
    // ignore storage errors
  }
  return { ...DEFAULT_ARENA_STATS };
}

function setCachedArenaStats(userId: string, stats: ArenaStats) {
  try {
    localStorage.setItem(`${STORAGE_KEY_PREFIX}${userId}`, JSON.stringify(stats));
    localStorage.setItem("flick:mind_arena_best", String(stats.bestMindScore));
    if (stats.bestDuelTaps > 0) {
      localStorage.setItem("flick:duel_pb", String(stats.bestDuelTaps));
    }
  } catch {
    // ignore storage errors
  }
}

async function persistStatsToServer(userId: string, stats: ArenaStats): Promise<void> {
  try {
    const { data: existing } = await supabase
      .from("user_settings")
      .select("theme")
      .eq("user_id", userId)
      .maybeSingle();

    const prevTheme =
      existing?.theme && typeof existing.theme === "object" && !Array.isArray(existing.theme)
        ? (existing.theme as Record<string, Json | undefined>)
        : {};

    const nextTheme: Record<string, Json | undefined> = {
      ...prevTheme,
      arenaStats: stats as unknown as Json,
    };

    if (existing) {
      await supabase
        .from("user_settings")
        .update({ theme: nextTheme as Json, updated_at: new Date().toISOString() })
        .eq("user_id", userId);
    } else {
      await supabase.from("user_settings").insert({
        user_id: userId,
        theme: nextTheme as Json,
        updated_at: new Date().toISOString(),
      });
    }
  } catch {
    // keep local cache silently
  }
}

export async function loadMyArenaStats(userId: string): Promise<ArenaStats> {
  const cached = getCachedArenaStats(userId);
  try {
    const { data } = await supabase
      .from("user_settings")
      .select("theme")
      .eq("user_id", userId)
      .maybeSingle();

    const themeObj =
      data?.theme && typeof data.theme === "object" && !Array.isArray(data.theme)
        ? (data.theme as Record<string, unknown>)
        : null;

    if (themeObj?.arenaStats) {
      const serverStats = sanitizeStats(themeObj.arenaStats);
      // Keep whichever has higher accumulated progress so offline rounds aren't lost
      const merged: ArenaStats =
        cached.totalPoints > serverStats.totalPoints || cached.gamesPlayed > serverStats.gamesPlayed
          ? {
              ...serverStats,
              totalPoints: Math.max(serverStats.totalPoints, cached.totalPoints),
              bestMindScore: Math.max(serverStats.bestMindScore, cached.bestMindScore),
              gamesPlayed: Math.max(serverStats.gamesPlayed, cached.gamesPlayed),
              wins: Math.max(serverStats.wins, cached.wins),
              losses: Math.max(serverStats.losses, cached.losses),
              draws: Math.max(serverStats.draws, cached.draws),
              correctAnswers: Math.max(serverStats.correctAnswers, cached.correctAnswers),
              totalQuestions: Math.max(serverStats.totalQuestions, cached.totalQuestions),
              bestDuelTaps: Math.max(serverStats.bestDuelTaps, cached.bestDuelTaps),
              lastScore: cached.updatedAt > serverStats.updatedAt ? cached.lastScore : serverStats.lastScore,
              updatedAt: cached.updatedAt > serverStats.updatedAt ? cached.updatedAt : serverStats.updatedAt,
            }
          : serverStats;
      setCachedArenaStats(userId, merged);
      return merged;
    }
  } catch {
    // fallback to cached
  }
  return cached;
}

export async function recordMindArenaResult(
  userId: string | undefined,
  roundScore: number,
  correctCount: number,
  totalCount: number
): Promise<ArenaStats> {
  const prev = getCachedArenaStats(userId);
  const next: ArenaStats = {
    ...prev,
    totalPoints: prev.totalPoints + Math.max(0, Math.floor(roundScore)),
    bestMindScore: Math.max(prev.bestMindScore, Math.max(0, Math.floor(roundScore))),
    gamesPlayed: prev.gamesPlayed + 1,
    correctAnswers: prev.correctAnswers + Math.max(0, correctCount),
    totalQuestions: prev.totalQuestions + Math.max(0, totalCount),
    lastScore: Math.max(0, Math.floor(roundScore)),
    updatedAt: new Date().toISOString(),
  };

  if (userId) {
    setCachedArenaStats(userId, next);
    await persistStatsToServer(userId, next);
    window.dispatchEvent(new CustomEvent("flick:arena-stats-updated", { detail: { userId, stats: next } }));
  }
  return next;
}

export async function recordDuelResult(
  userId: string | undefined,
  myTaps: number,
  opponentTaps: number
): Promise<ArenaStats> {
  const prev = getCachedArenaStats(userId);
  const outcome = myTaps > opponentTaps ? "win" : myTaps === opponentTaps ? "draw" : "loss";
  const bonusPts = outcome === "win" ? 250 : outcome === "draw" ? 100 : 40;
  const tapPts = Math.max(0, myTaps) * 5;
  const earned = bonusPts + tapPts;

  const next: ArenaStats = {
    ...prev,
    totalPoints: prev.totalPoints + earned,
    gamesPlayed: prev.gamesPlayed + 1,
    wins: prev.wins + (outcome === "win" ? 1 : 0),
    losses: prev.losses + (outcome === "loss" ? 1 : 0),
    draws: prev.draws + (outcome === "draw" ? 1 : 0),
    bestDuelTaps: Math.max(prev.bestDuelTaps, Math.max(0, myTaps)),
    lastScore: earned,
    updatedAt: new Date().toISOString(),
  };

  if (userId) {
    setCachedArenaStats(userId, next);
    await persistStatsToServer(userId, next);
    window.dispatchEvent(new CustomEvent("flick:arena-stats-updated", { detail: { userId, stats: next } }));
  }
  return next;
}

export async function fetchArenaLeaderboard(currentUserId?: string): Promise<ArenaLeaderboardEntry[]> {
  const [profilesRes, settingsRes] = await Promise.all([
    supabase.from("profiles").select("id, handle, display_name, avatar_url, bio").limit(60),
    supabase.from("user_settings").select("user_id, theme").limit(60),
  ]);

  const profiles = profilesRes.data ?? [];
  const statsByUser = new Map<string, ArenaStats>();

  for (const row of settingsRes.data ?? []) {
    const themeObj =
      row.theme && typeof row.theme === "object" && !Array.isArray(row.theme)
        ? (row.theme as Record<string, unknown>)
        : null;
    if (themeObj?.arenaStats) {
      statsByUser.set(row.user_id, sanitizeStats(themeObj.arenaStats));
    }
  }

  // Merge current user's freshest local stats so results show immediately
  if (currentUserId) {
    const local = getCachedArenaStats(currentUserId);
    const server = statsByUser.get(currentUserId);
    if (!server || local.totalPoints >= server.totalPoints) {
      statsByUser.set(currentUserId, local);
    }
  }

  const entries: ArenaLeaderboardEntry[] = profiles.map((p) => {
    const s = statsByUser.get(p.id) ?? DEFAULT_ARENA_STATS;
    const accuracy = s.totalQuestions > 0 ? Math.round((s.correctAnswers / s.totalQuestions) * 100) : 0;
    return {
      id: p.id,
      handle: p.handle || "flicker",
      display_name: p.display_name || "Flicker",
      avatar_url: p.avatar_url,
      bio: p.bio,
      rank: 0,
      totalPoints: s.totalPoints,
      bestMindScore: s.bestMindScore,
      gamesPlayed: s.gamesPlayed,
      wins: s.wins,
      losses: s.losses,
      bestDuelTaps: s.bestDuelTaps,
      accuracy,
      isCurrentUser: Boolean(currentUserId && p.id === currentUserId),
    };
  });

  // Sort by totalPoints desc, then bestMindScore desc, then gamesPlayed desc, then display_name asc
  entries.sort((a, b) => {
    if (b.totalPoints !== a.totalPoints) return b.totalPoints - a.totalPoints;
    if (b.bestMindScore !== a.bestMindScore) return b.bestMindScore - a.bestMindScore;
    if (b.gamesPlayed !== a.gamesPlayed) return b.gamesPlayed - a.gamesPlayed;
    return a.display_name.localeCompare(b.display_name);
  });

  return entries.map((entry, idx) => ({
    ...entry,
    rank: idx + 1,
  }));
}
