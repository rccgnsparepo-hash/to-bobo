// Intelligent Rule-Based User Engagement Engine (strictly zero AI / LLM calls).
// Evaluates profile completeness, inactivity, posting cadence, quiet hours, timezone,
// active-app state, and per-category opt-out preferences to generate helpful, low-noise prompts.

import { readAppPrefs } from "@/lib/appPrefs";

export interface EngagementProfileSnapshot {
  id: string;
  avatar_url?: string | null;
  cover_url?: string | null;
  banner_url?: string | null;
  bio?: string | null;
  display_name?: string | null;
  handle?: string | null;
  interests?: string[] | null;
  last_post_at?: string | null;
  last_active_at?: string | null;
}

export interface EngagementPolicy {
  profileReminderCooldownHours: number;
  maxProfileRemindersPerWeek: number;
  postingReminderMaxPerDay: number;
  reengagementInactiveDays: number;
  reengagementCooldownDays: number;
  respectQuietHours: boolean;
}

export const DEFAULT_ENGAGEMENT_POLICY: EngagementPolicy = {
  profileReminderCooldownHours: 48,
  maxProfileRemindersPerWeek: 2,
  postingReminderMaxPerDay: 1,
  reengagementInactiveDays: 5,
  reengagementCooldownDays: 7,
  respectQuietHours: true,
};

export interface EngagementPrompt {
  id: string;
  category: "profile" | "posting" | "reengagement";
  title: string;
  body: string;
  deepLink: string;
  ctaLabel: string;
  missingFields?: string[];
  reason: string;
}

const HISTORY_KEY = "flick:engagement_history_v1";
const POLICY_KEY = "flick:engagement_policy_v1";

interface EngagementHistory {
  lastProfileReminderAt?: number;
  profileReminderTimestamps?: number[];
  lastPostingReminderAt?: number;
  lastReengagementAt?: number;
  dismissedIds?: string[];
}

function readHistory(): EngagementHistory {
  try {
    const raw = localStorage.getItem(HISTORY_KEY);
    return raw ? (JSON.parse(raw) as EngagementHistory) : {};
  } catch {
    return {};
  }
}

function saveHistory(h: EngagementHistory) {
  try {
    localStorage.setItem(HISTORY_KEY, JSON.stringify(h));
  } catch {}
}

export function readEngagementPolicy(): EngagementPolicy {
  try {
    const raw = localStorage.getItem(POLICY_KEY);
    if (!raw) return DEFAULT_ENGAGEMENT_POLICY;
    return { ...DEFAULT_ENGAGEMENT_POLICY, ...(JSON.parse(raw) as Partial<EngagementPolicy>) };
  } catch {
    return DEFAULT_ENGAGEMENT_POLICY;
  }
}

export function saveEngagementPolicy(patch: Partial<EngagementPolicy>): EngagementPolicy {
  const next = { ...readEngagementPolicy(), ...patch };
  try {
    localStorage.setItem(POLICY_KEY, JSON.stringify(next));
  } catch {}
  return next;
}

export function isWithinQuietHours(now = new Date()): boolean {
  try {
    const raw = localStorage.getItem("flick:notif-prefs");
    if (!raw) return false;
    const np = JSON.parse(raw) as { quietHours?: boolean; quietFrom?: number; quietTo?: number };
    if (!np?.quietHours) return false;
    const from = typeof np.quietFrom === "number" ? np.quietFrom : 22;
    const to = typeof np.quietTo === "number" ? np.quietTo : 7;
    const h = now.getHours();
    return from <= to ? h >= from && h < to : h >= from || h < to;
  } catch {
    return false;
  }
}

export function getMissingProfileFields(profile: EngagementProfileSnapshot | null | undefined): string[] {
  if (!profile) return [];
  const missing: string[] = [];
  if (!profile.avatar_url || !profile.avatar_url.trim()) missing.push("profile photo");
  if (!profile.bio || profile.bio.trim().length < 4) missing.push("bio");
  const hasBanner = Boolean((profile.cover_url && profile.cover_url.trim()) || (profile.banner_url && profile.banner_url.trim()));
  if (!hasBanner) missing.push("cover banner");
  if (Array.isArray(profile.interests) && profile.interests.length === 0) missing.push("interests");
  return missing;
}

export function recordEngagementShown(category: EngagementPrompt["category"], id?: string) {
  const now = Date.now();
  const hist = readHistory();
  if (category === "profile") {
    const weekAgo = now - 7 * 24 * 3600 * 1000;
    const recent = (hist.profileReminderTimestamps ?? []).filter((t) => t > weekAgo);
    hist.lastProfileReminderAt = now;
    hist.profileReminderTimestamps = [...recent, now];
  } else if (category === "posting") {
    hist.lastPostingReminderAt = now;
  } else if (category === "reengagement") {
    hist.lastReengagementAt = now;
  }
  if (id) {
    hist.dismissedIds = Array.from(new Set([...(hist.dismissedIds ?? []), id])).slice(-50);
  }
  saveHistory(hist);
}

export function dismissEngagementPrompt(id: string) {
  const hist = readHistory();
  hist.dismissedIds = Array.from(new Set([...(hist.dismissedIds ?? []), id])).slice(-50);
  saveHistory(hist);
}

export function evaluateEngagementPrompts(
  profile: EngagementProfileSnapshot | null | undefined,
  options?: { isAppVisible?: boolean; now?: number }
): EngagementPrompt[] {
  if (!profile?.id) return [];
  const prefs = readAppPrefs();

  const policy = readEngagementPolicy();
  const nowMs = options?.now ?? Date.now();
  const nowDate = new Date(nowMs);
  if (policy.respectQuietHours && isWithinQuietHours(nowDate)) return [];

  const hist = readHistory();
  const out: EngagementPrompt[] = [];

  // 1. Profile completion reminders (auto-stop when profile is complete)
  const missing = getMissingProfileFields(profile);
  if (prefs.notificationsEngagementProfile !== false && missing.length > 0) {
    const cooldownMs = policy.profileReminderCooldownHours * 3600 * 1000;
    const weekAgo = nowMs - 7 * 24 * 3600 * 1000;
    const recentCount = (hist.profileReminderTimestamps ?? []).filter((t) => t > weekAgo).length;
    const underCooldown = !hist.lastProfileReminderAt || nowMs - hist.lastProfileReminderAt >= cooldownMs;
    if (underCooldown && recentCount < policy.maxProfileRemindersPerWeek) {
      const id = `eng:profile:${missing.join(",")}`;
      const label = missing.slice(0, 2).join(" and ");
      out.push({
        id,
        category: "profile",
        title: "Finish setting up your Flick profile",
        body: `Add your ${label} so friends and communities can recognise you.`,
        deepLink: "/profile",
        ctaLabel: "Complete profile",
        missingFields: missing,
        reason: `Missing: ${missing.join(", ")}`,
      });
    }
  }

  // 2. Gentle posting reminder (opt-in, max 1/day, never spammy while actively chatting)
  if (prefs.notificationsEngagementPosting === true && !options?.isAppVisible) {
    const dayMs = 24 * 3600 * 1000;
    const lastPostMs = profile.last_post_at ? Date.parse(profile.last_post_at) : 0;
    const lastReminderOk = !hist.lastPostingReminderAt || nowMs - hist.lastPostingReminderAt >= dayMs;
    if (lastReminderOk && (!lastPostMs || nowMs - lastPostMs > 3 * dayMs)) {
      out.push({
        id: `eng:posting:${nowDate.toISOString().slice(0, 10)}`,
        category: "posting",
        title: "Share a moment on Flick",
        body: "Post a quick update, photo, or thought with your circle today.",
        deepLink: "/camera",
        ctaLabel: "Create a Flick",
        reason: "No recent post in 3+ days",
      });
    }
  }

  // 3. Re-engagement nudge (strictly suppressed when app is open)
  if (prefs.notificationsEngagementReengage !== false && !options?.isAppVisible) {
    const lastActiveMs = profile.last_active_at ? Date.parse(profile.last_active_at) : nowMs;
    const inactiveMs = policy.reengagementInactiveDays * 24 * 3600 * 1000;
    const cooldownMs = policy.reengagementCooldownDays * 24 * 3600 * 1000;
    const cooldownOk = !hist.lastReengagementAt || nowMs - hist.lastReengagementAt >= cooldownMs;
    if (cooldownOk && nowMs - lastActiveMs >= inactiveMs) {
      out.push({
        id: `eng:reengage:${nowDate.toISOString().slice(0, 10)}`,
        category: "reengagement",
        title: "Catch up on Flick",
        body: "See new flicks, music drops, and MTU Space discussions waiting for you.",
        deepLink: "/",
        ctaLabel: "Open Flick",
        reason: `Inactive ${policy.reengagementInactiveDays}+ days`,
      });
    }
  }

  const dismissed = new Set(hist.dismissedIds ?? []);
  return out.filter((p) => !dismissed.has(p.id));
}
