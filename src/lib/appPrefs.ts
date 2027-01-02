// App-wide, instantly-applied local preferences synced with Supabase user_settings.
import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import type { Json } from "@/integrations/supabase/types";
import {
  readPersistentAuthItem,
  writePersistentAuthItem,
} from "@/integrations/supabase/nativeAuthStorage";

export type AppPrefs = {
  /** iOS-style in-app news banners */
  newsPopups: boolean;
  /** Interval between banners, seconds */
  newsIntervalSec: number;
  /** Also fire a system notification when the app is in the background */
  newsExternal: boolean;
  /** Private account */
  privateAccount: boolean;
  /** Ids marked as close friends */
  closeFriends: string[];
  /** Story authors hidden from your stories bar */
  hiddenStoryUsers: string[];
  /** Who may DM you */
  dmFrom: "everyone" | "closeFriends" | "nobody";
  /** Allow tags & mentions notifications */
  allowTags: boolean;
  /** Open the share sheet automatically after posting */
  autoShareOnPost: boolean;
  /** Daily time limit in minutes (0 = off) */
  dailyLimitMin: number;
  /** Screen time security PIN (default 1234) */
  screenTimePin: string;
  /** Your own posts hidden from your profile grid */
  archivedPosts: string[];
  /** Who can reply to your stories */
  storyRepliesFrom: "everyone" | "closeFriends" | "off";
  /** Show activity online status */
  showActivityStatus: boolean;
  /** Show read receipts */
  readReceipts: boolean;
  /** Notification categories */
  notificationsDMs: boolean;
  notificationsLikes: boolean;
  notificationsFlickers: boolean;
  notificationsComments: boolean;
  notificationsStories: boolean;
  /** Tablet optimization */
  tabletAdaptiveLayout: boolean;
  tabletSideBySideFeed: boolean;
  /** Background services & sync */
  backgroundSyncEnabled: boolean;
  /** Optional persistent foreground status notification on Android */
  backgroundOngoingStatus: boolean;
  /** Retry deferred uploads when connectivity returns */
  backgroundUploads: boolean;
  /** Master toggle for social notifications (likes, follows, comments, stories, mentions) */
  socialNotificationsEnabled: boolean;
  /** Prefer unmetered Wi-Fi for background sync */
  dataSavingMode: boolean;
  /** Show sender display name in remote push alerts (off by default; message text is never sent to OneSignal) */
  showMessagePreviewInPush: boolean;
  /** Deprecated: typing indicators are strictly in-app ephemeral and never sent as push */
  typingPushAlerts: boolean;
  /** Granular message notification privacy controls */
  notificationsGroups: boolean;
  notifShowMessageContent: boolean;
  notifShowSenderName: boolean;
  notifShowProfilePicture: boolean;
  notifLockScreenPreviewsOnlyUnlocked: boolean;
  notifQuickReplyEnabled: boolean;
  /** Call notification controls */
  notificationsCalls: boolean;
  notificationsMissedCalls: boolean;
  notificationsCallSounds: boolean;
  /** News Wire breaking news push alerts */
  newsBreakingAlerts: boolean;
  /** News Wire alerts when followed creators publish new videos */
  newsCreatorVideoAlerts: boolean;
  /** News Wire trending video & story digests */
  newsTrendingAlerts: boolean;
  /** Music alerts */
  notificationsMusic: boolean;
  notificationsArtistUpdates: boolean;
  /** Product & feature announcements */
  notificationsProductUpdates: boolean;
  /** Community: MTU Space & Alumni */
  notificationsMtuSpace: boolean;
  notificationsAlumniSpace: boolean;
  notificationsAlumniEvents: boolean;
  /** Intelligent rule-based engagement reminders */
  notificationsEngagementProfile: boolean;
  notificationsEngagementPosting: boolean;
  notificationsEngagementReengage: boolean;
  /** Enter key behavior in chat composer */
  enterKeyMode: "send" | "newline";
  /** Automatically download incoming chat media */
  mediaAutoDownload: boolean;
  /** Default playback speed for voice notes */
  voicePlaybackSpeed: 1 | 1.25 | 1.5 | 2;
  /** Share what I'm listening to in chats / profiles */
  shareNowPlaying: boolean;
  /** Show live lyric previews in shared Now Playing cards */
  showLyricsInChat: boolean;
  /** Enable Android music notification and lock screen controls */
  androidMusicNotification: boolean;
  /** Enable Windows / desktop media controls and SMTC integration */
  desktopMediaControls: boolean;
};

export const DEFAULT_APP_PREFS: AppPrefs = {
  newsPopups: true,
  newsIntervalSec: 29,
  newsExternal: true,
  privateAccount: false,
  closeFriends: [],
  hiddenStoryUsers: [],
  dmFrom: "everyone",
  allowTags: true,
  autoShareOnPost: false,
  dailyLimitMin: 0,
  screenTimePin: "1234",
  archivedPosts: [],
  storyRepliesFrom: "everyone",
  showActivityStatus: true,
  readReceipts: true,
  notificationsDMs: true,
  notificationsLikes: true,
  notificationsFlickers: true,
  notificationsComments: true,
  notificationsStories: true,
  tabletAdaptiveLayout: true,
  tabletSideBySideFeed: false,
  backgroundSyncEnabled: true,
  backgroundOngoingStatus: false,
  backgroundUploads: true,
  socialNotificationsEnabled: true,
  dataSavingMode: false,
  showMessagePreviewInPush: true,
  typingPushAlerts: false,
  notificationsGroups: true,
  notifShowMessageContent: true,
  notifShowSenderName: true,
  notifShowProfilePicture: true,
  notifLockScreenPreviewsOnlyUnlocked: false,
  notifQuickReplyEnabled: true,
  notificationsCalls: true,
  notificationsMissedCalls: true,
  notificationsCallSounds: true,
  newsBreakingAlerts: true,
  newsCreatorVideoAlerts: true,
  newsTrendingAlerts: true,
  notificationsMusic: true,
  notificationsArtistUpdates: true,
  notificationsProductUpdates: true,
  notificationsMtuSpace: true,
  notificationsAlumniSpace: true,
  notificationsAlumniEvents: true,
  notificationsEngagementProfile: true,
  notificationsEngagementPosting: false,
  notificationsEngagementReengage: true,
  enterKeyMode: "send",
  mediaAutoDownload: true,
  voicePlaybackSpeed: 1,
  shareNowPlaying: true,
  showLyricsInChat: true,
  androidMusicNotification: true,
  desktopMediaControls: true,
};

const KEY = "flick:app-prefs";
const EVT = "flick:app-prefs-changed";
let cloudUserId: string | null = null;
let cloudSaveTimer: number | null = null;

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return Boolean(v) && typeof v === "object" && !Array.isArray(v);
}

/**
 * Safely merges appPrefs under `user_settings.theme.appPrefs` so theme settings
 * and `is_premium` are never overwritten.
 */
function scheduleCloudSave(p: AppPrefs) {
  if (!cloudUserId || typeof window === "undefined") return;
  const uid = cloudUserId;
  if (cloudSaveTimer) window.clearTimeout(cloudSaveTimer);
  cloudSaveTimer = window.setTimeout(async () => {
    try {
      const { data: existing } = await supabase
        .from("user_settings")
        .select("theme")
        .eq("user_id", uid)
        .maybeSingle();

      const currentTheme = isPlainObject(existing?.theme) ? existing.theme : {};
      const nextTheme = { ...currentTheme, appPrefs: p } as unknown as Json;

      if (existing) {
        await supabase
          .from("user_settings")
          .update({ theme: nextTheme, updated_at: new Date().toISOString() })
          .eq("user_id", uid);
      } else {
        await supabase.from("user_settings").insert({
          user_id: uid,
          theme: nextTheme,
          updated_at: new Date().toISOString(),
        });
      }
    } catch {
      /* offline or RLS unavailable — local cache stays authoritative */
    }
  }, 450);
}

export async function syncAppPrefsFromCloud(userId: string): Promise<AppPrefs> {
  cloudUserId = userId;
  const local = readAppPrefs();
  try {
    const { data } = await supabase
      .from("user_settings")
      .select("theme")
      .eq("user_id", userId)
      .maybeSingle();

    const themeObj = isPlainObject(data?.theme) ? data.theme : null;
    const remote = themeObj && isPlainObject(themeObj.appPrefs)
      ? (themeObj.appPrefs as Partial<AppPrefs>)
      : null;

    if (remote) {
      const merged: AppPrefs = { ...DEFAULT_APP_PREFS, ...local, ...remote };
      try {
        writePersistentAuthItem(KEY, JSON.stringify(merged));
      } catch {
        /* noop */
      }
      window.dispatchEvent(new Event(EVT));
      return merged;
    }
  } catch {
    /* ignore transient network error */
  }
  return local;
}

export function clearAppPrefsCloudUser() {
  cloudUserId = null;
  if (cloudSaveTimer) {
    window.clearTimeout(cloudSaveTimer);
    cloudSaveTimer = null;
  }
}

export function readAppPrefs(): AppPrefs {
  try {
    const raw = readPersistentAuthItem(KEY);
    return raw ? { ...DEFAULT_APP_PREFS, ...(JSON.parse(raw) as Partial<AppPrefs>) } : DEFAULT_APP_PREFS;
  } catch {
    return DEFAULT_APP_PREFS;
  }
}

export function writeAppPrefs(p: AppPrefs, opts?: { skipCloud?: boolean }) {
  try {
    writePersistentAuthItem(KEY, JSON.stringify(p));
  } catch {
    /* noop */
  }
  window.dispatchEvent(new Event(EVT));
  if (!opts?.skipCloud) {
    scheduleCloudSave(p);
  }
}

export function useAppPrefs() {
  const [prefs, setPrefs] = useState<AppPrefs>(readAppPrefs);
  useEffect(() => {
    const sync = () => setPrefs(readAppPrefs());
    const onStorage = (e: StorageEvent) => {
      if (e.key === KEY || e.key === "flick:notif-prefs") {
        sync();
        window.dispatchEvent(new Event(EVT));
      }
    };
    window.addEventListener(EVT, sync);
    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener(EVT, sync);
      window.removeEventListener("storage", onStorage);
    };
  }, []);
  const update = (patch: Partial<AppPrefs>) => {
    const next = { ...readAppPrefs(), ...patch };
    writeAppPrefs(next);
    setPrefs(next);
  };
  return { prefs, update };
}

/**
 * Returns false if the user toggled off the specific notification category in Settings
 * or Notification Preferences (including Quiet Hours).
 */
export function isNotificationCategoryEnabled(kind: string): boolean {
  const p = readAppPrefs();
  const normalized = (kind || "").toLowerCase();

  // 1. Cross-check with notif-prefs and Quiet Hours if set in Notification Center
  try {
    const rawNotifPrefs = localStorage.getItem("flick:notif-prefs");
    if (rawNotifPrefs) {
      const np = JSON.parse(rawNotifPrefs);
      if (np?.quietHours) {
        const h = new Date().getHours();
        const inQuiet =
          np.quietFrom <= np.quietTo
            ? h >= np.quietFrom && h < np.quietTo
            : h >= np.quietFrom || h < np.quietTo;
        if (inQuiet) return false;
      }
      if (
        (normalized === "message" || normalized === "chat" || normalized === "dm" || normalized === "typing") &&
        np?.message === false
      ) {
        return false;
      }
      if ((normalized === "like" || normalized === "reaction") && np?.like === false) {
        return false;
      }
      if ((normalized === "comment" || normalized === "reply") && np?.comment === false) {
        return false;
      }
      if (normalized === "story" && np?.story === false) {
        return false;
      }
      if (normalized === "post" && np?.post === false) {
        return false;
      }
      if ((normalized === "mention" || normalized === "tag") && np?.mention === false) {
        return false;
      }
    }
  } catch {}

  // 2. Check main App Settings toggles
  switch (normalized) {
    case "message":
    case "chat":
    case "dm":
      return p.notificationsDMs;
    case "group_message":
      return p.notificationsDMs && p.notificationsGroups;
    case "typing":
    case "typing_start":
    case "typing_stop":
    case "typing_sent":
      // Typing events are strictly ephemeral in-app indicators, never notifications.
      return false;
    case "call":
    case "call_invite":
      return p.notificationsCalls;
    case "call_missed":
      return p.notificationsMissedCalls;
    case "like":
    case "reaction":
      return p.socialNotificationsEnabled && p.notificationsLikes;
    case "flicker":
    case "follow":
      return p.socialNotificationsEnabled && p.notificationsFlickers;
    case "comment":
    case "reply":
      return p.socialNotificationsEnabled && p.notificationsComments;
    case "story":
    case "story_reaction":
    case "story_reply":
      return p.socialNotificationsEnabled && p.notificationsStories;
    case "tag":
    case "mention":
      return p.socialNotificationsEnabled && p.allowTags;
    case "breaking":
    case "breaking_news":
      return p.newsPopups && p.newsBreakingAlerts;
    case "creator_video":
      return p.newsPopups && p.newsCreatorVideoAlerts;
    case "news_video":
      return p.newsPopups && p.newsTrendingAlerts;
    case "news":
    case "news_wire":
    case "institutional_news":
      return p.newsPopups;
    case "music":
    case "music_release":
      return p.notificationsMusic;
    case "artist_update":
      return p.notificationsMusic && p.notificationsArtistUpdates;
    case "product_update":
    case "feature_announcement":
    case "app_update":
    case "whats_new":
      return p.notificationsProductUpdates;
    case "mtu_space":
      return p.notificationsMtuSpace;
    case "alumni":
    case "alumni_announcement":
    case "alumni_opportunity":
    case "alumni_reply":
      return p.notificationsAlumniSpace;
    case "alumni_event":
      return p.notificationsAlumniSpace && p.notificationsAlumniEvents;
    case "profile_reminder":
      return p.notificationsEngagementProfile;
    case "posting_reminder":
      return p.notificationsEngagementPosting;
    case "reengage_reminder":
      return p.notificationsEngagementReengage;
    default:
      return true;
  }
}

