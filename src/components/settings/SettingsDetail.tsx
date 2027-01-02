import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion } from "framer-motion";
import {
  ArrowLeft,
  Bookmark,
  RotateCcw,
  Search,
  Star,
  Slash,
  Heart,
  MessageSquare,
  Repeat2,
  Clock,
  Bell,
  Tablet,
  EyeOff,
  Shield,
  KeyRound,
  ExternalLink,
  Check,
  Smartphone,
  Sliders,
  Volume2,
  VolumeX,
  Lock,
  BarChart3,
  Copy,
  Download,
  BadgeCheck,
  LogOut,
  Loader2,
  FileCheck,
  Share2,
  Sun,
  Moon,
} from "lucide-react";
import { ListRowSkeleton, ProfilePostsSkeleton } from "@/components/ui/flick-skeletons";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth";
import { Avatar } from "@/components/Avatar";
import { useAppPrefs } from "@/lib/appPrefs";
import { useThemeMode, useUiTheme } from "@/lib/themeMode";
import {
  GraffitiArrowDecal,
  GraffitiLogo,
  GraffitiSprayCanDecal,
  ScrapbookLogo,
} from "@/components/theme/ThemeChrome";
import {
  formatDuration,
  readUsage,
  todaySeconds,
  weekAverageSeconds,
} from "@/lib/usage";
import { toast } from "sonner";
import { useNavigate } from "react-router-dom";
import { notificationAudio } from "@/lib/notificationAudio";
import { soundEngine } from "@/lib/soundEngine";
import { isOnlinePrivacyEnabled, setOnlinePrivacyEnabled } from "@/lib/presence";
import { unmuteUser } from "@/lib/safety/safetyService";
import { setPeerMutedLocal } from "@/lib/notifications/muteStore";
import { copyAppLink, getAppHomeUrl, getProfileShareUrl, shareOrCopyAppLink } from "@/lib/appLinks";
import { PWAInstallButton } from "@/components/pwa/PWAInstallButton";
import {
  generateUserDataArchive,
  getCloseFriends,
  getPrivacySettings,
  toggleCloseFriend as toggleCloudCloseFriend,
  updatePrivacySettings,
  type PrivacySettings,
} from "@/lib/privacy/privacyService";
import { MediaStoragePanel } from "./MediaStoragePanel";
import { AppUpdatesPanel } from "./AppUpdatesPanel";
import { BackgroundActivityPanel } from "./BackgroundActivityPanel";
import { CallSettingsPanel } from "./CallSettingsPanel";

export type SettingsPanel =
  | "appearance"
  | "saved"
  | "archive"
  | "activity"
  | "time"
  | "insights"
  | "privacy"
  | "closeFriends"
  | "blocked"
  | "muted"
  | "notifications"
  | "calls"
  | "background"
  | "tablet"
  | "hideStory"
  | "messages"
  | "mediaStorage"
  | "updates"
  | "tools";

const TITLES: Record<SettingsPanel, string> = {
  appearance: "Appearance",
  saved: "Saved Flicks",
  archive: "Archived Flicks",
  activity: "Your Activity",
  time: "Time Management",
  insights: "Creator Insights",
  privacy: "Account Privacy",
  closeFriends: "Close Friends",
  blocked: "Blocked Accounts",
  muted: "Muted Chats & Accounts",
  notifications: "Notifications",
  calls: "Calls & Permissions",
  background: "Background Activity",
  tablet: "Flick for Tablets & PC",
  hideStory: "Hide Story From",
  messages: "Messages & Story Replies",
  mediaStorage: "Media & Storage",
  updates: "Flick Update Center",
  tools: "Account Tools",
};

type RichPost = {
  id: string;
  content: string;
  image_url: string | null;
  media_url: string | null;
  media_type: string | null;
  created_at: string;
  author: {
    id: string;
    handle: string;
    display_name: string;
    avatar_url: string | null;
  } | null;
};

type MiniProfile = {
  id: string;
  handle: string;
  display_name: string;
  avatar_url: string | null;
};

export function SettingsDetail({
  panel,
  onClose,
}: {
  panel: SettingsPanel | null;
  onClose: () => void;
}) {
  const navigate = useNavigate();
  const { user, profile, signOut } = useAuth();
  const { prefs, update } = useAppPrefs();
  const { mode: themeMode, setMode: setThemeMode } = useThemeMode();
  const { uiTheme, setUiTheme } = useUiTheme();
  const [posts, setPosts] = useState<RichPost[]>([]);
  const [people, setPeople] = useState<MiniProfile[]>([]);
  const [mutedChats, setMutedChats] = useState<MiniProfile[]>([]);
  const [mutedAccounts, setMutedAccounts] = useState<MiniProfile[]>([]);
  const [query, setQuery] = useState("");
  const [counts, setCounts] = useState({
    flicks: 0,
    likesGiven: 0,
    comments: 0,
    saved: 0,
    likesGot: 0,
    commentsGot: 0,
    resharesGot: 0,
  });
  const [loading, setLoading] = useState(false);
  const [pinDraft, setPinDraft] = useState(prefs.screenTimePin || "1234");
  const [editingPin, setEditingPin] = useState(false);
  const [voiceEnabled, setVoiceEnabled] = useState(() => notificationAudio.isVoiceEnabled());
  const [soundEffectEnabled, setSoundEffectEnabled] = useState(() => soundEngine.isSoundEnabled());
  const [onlinePrivacy, setOnlinePrivacy] = useState(() => isOnlinePrivacyEnabled());
  const [cloudPrivacy, setCloudPrivacy] = useState<PrivacySettings | null>(null);
  const [closeFriendIds, setCloseFriendIds] = useState<string[]>(prefs.closeFriends || []);
  const [exportingData, setExportingData] = useState(false);
  const [exportLink, setExportLink] = useState<{ url: string; filename: string } | null>(null);

  const usage = useMemo(() => readUsage(), [panel]);

  // Keep sound, voice, online status, privacy, and close friends synced with Privacy Center
  useEffect(() => {
    const syncSound = () => setSoundEffectEnabled(soundEngine.isSoundEnabled());
    const syncVoice = () => setVoiceEnabled(notificationAudio.isVoiceEnabled());
    const syncPresence = () => setOnlinePrivacy(isOnlinePrivacyEnabled());
    const syncPrivacy = (e: Event) => {
      const detail = (e as CustomEvent<PrivacySettings>).detail;
      if (detail) {
        setCloudPrivacy(detail);
        setOnlinePrivacy(Boolean(detail.show_chat_presence));
      }
    };
    const syncCloseFriends = () => {
      if (!user) return;
      void getCloseFriends(user.id).then((list) => {
        const ids = list.map((f) => f.id);
        setCloseFriendIds(ids);
      });
    };

    window.addEventListener("flick:sound-pref-updated", syncSound);
    window.addEventListener("flick:voice-pref-updated", syncVoice);
    window.addEventListener("flick:presence-update", syncPresence);
    window.addEventListener("flick:app-prefs-changed", syncPresence);
    window.addEventListener("flick:privacy-updated", syncPrivacy);
    window.addEventListener("flick:close-friends-updated", syncCloseFriends);

    return () => {
      window.removeEventListener("flick:sound-pref-updated", syncSound);
      window.removeEventListener("flick:voice-pref-updated", syncVoice);
      window.removeEventListener("flick:presence-update", syncPresence);
      window.removeEventListener("flick:app-prefs-changed", syncPresence);
      window.removeEventListener("flick:privacy-updated", syncPrivacy);
      window.removeEventListener("flick:close-friends-updated", syncCloseFriends);
    };
  }, [user?.id]);

  // Hydrate unified privacy settings from Supabase when privacy/messages/closeFriends panels open
  useEffect(() => {
    if (!user || !panel) return;
    if (panel === "privacy" || panel === "messages") {
      void getPrivacySettings(user.id).then((ps) => {
        setCloudPrivacy(ps);
        setOnlinePrivacy(Boolean(ps.show_chat_presence));
      });
    }
    if (panel === "closeFriends") {
      void getCloseFriends(user.id).then((list) => {
        setCloseFriendIds(list.map((f) => f.id));
      });
    }
  }, [user?.id, panel]);

  useEffect(() => {
    if (!panel || !user) return;
    let cancelled = false;

    const run = async () => {
      setLoading(true);

      // 1. Saved Flicks (Rich cards with author info and direct tap redirect)
      if (panel === "saved") {
        const { data: savedRows } = await supabase
          .from("saved_posts")
          .select("post_id, created_at")
          .eq("user_id", user.id)
          .order("created_at", { ascending: false });

        const ids = (savedRows ?? []).map((r) => r.post_id);
        if (ids.length) {
          const { data: ps } = await supabase
            .from("posts")
            .select(
              "id, content, image_url, media_url, media_type, created_at, author:profiles!posts_author_id_fkey (id, handle, display_name, avatar_url)"
            )
            .in("id", ids);

          if (!cancelled) setPosts((ps ?? []) as unknown as RichPost[]);
        } else {
          if (!cancelled) setPosts([]);
        }
      }

      // 2. Archived Flicks
      if (panel === "archive") {
        const ids = prefs.archivedPosts ?? [];
        if (ids.length) {
          const { data: ps } = await supabase
            .from("posts")
            .select(
              "id, content, image_url, media_url, media_type, created_at, author:profiles!posts_author_id_fkey (id, handle, display_name, avatar_url)"
            )
            .in("id", ids);
          if (!cancelled) setPosts((ps ?? []) as unknown as RichPost[]);
        } else {
          if (!cancelled) setPosts([]);
        }
      }

      // 3. Activity / Insights
      if (panel === "activity" || panel === "insights") {
        const mine = await supabase.from("posts").select("id").eq("author_id", user.id);
        const myIds = (mine.data ?? []).map((p) => p.id);
        const [pc, lg, cm, sv, lr, cr, rr] = await Promise.all([
          supabase.from("posts").select("id", { count: "exact", head: true }).eq("author_id", user.id),
          supabase.from("likes").select("post_id", { count: "exact", head: true }).eq("user_id", user.id),
          supabase.from("comments").select("id", { count: "exact", head: true }).eq("author_id", user.id),
          supabase.from("saved_posts").select("post_id", { count: "exact", head: true }).eq("user_id", user.id),
          myIds.length ? supabase.from("likes").select("post_id", { count: "exact", head: true }).in("post_id", myIds) : Promise.resolve({ count: 0 }),
          myIds.length ? supabase.from("comments").select("id", { count: "exact", head: true }).in("post_id", myIds) : Promise.resolve({ count: 0 }),
          myIds.length ? supabase.from("reshares").select("post_id", { count: "exact", head: true }).in("post_id", myIds) : Promise.resolve({ count: 0 }),
        ]);

        if (!cancelled) {
          setCounts({
            flicks: pc.count ?? 0,
            likesGiven: lg.count ?? 0,
            comments: cm.count ?? 0,
            saved: sv.count ?? 0,
            likesGot: lr.count ?? 0,
            commentsGot: cr.count ?? 0,
            resharesGot: rr.count ?? 0,
          });
        }
      }

      // 4. Close friends / Hide story / Blocked
      if (panel === "closeFriends" || panel === "hideStory") {
        const { data } = await supabase
          .from("profiles")
          .select("id, handle, display_name, avatar_url")
          .neq("id", user.id)
          .limit(50);
        if (!cancelled) setPeople((data ?? []) as MiniProfile[]);
      }

      if (panel === "blocked") {
        const { data } = await supabase.from("blocks").select("blocked_id").eq("blocker_id", user.id);
        const ids = (data ?? []).map((b) => b.blocked_id);
        if (ids.length) {
          const { data: ps } = await supabase
            .from("profiles")
            .select("id, handle, display_name, avatar_url")
            .in("id", ids);
          if (!cancelled) setPeople((ps ?? []) as MiniProfile[]);
        } else {
          if (!cancelled) setPeople([]);
        }
      }

      if (panel === "muted") {
        const [{ data: mc }, { data: um }] = await Promise.all([
          supabase.from("muted_chats").select("peer_id").eq("owner_id", user.id),
          supabase.from("user_mutes").select("muted_user_id").eq("user_id", user.id),
        ]);
        const chatIds = (mc ?? []).map((r) => r.peer_id);
        const userIds = (um ?? []).map((r) => r.muted_user_id);
        const [chatProfs, userProfs] = await Promise.all([
          chatIds.length
            ? supabase.from("profiles").select("id, handle, display_name, avatar_url").in("id", chatIds)
            : Promise.resolve({ data: [] }),
          userIds.length
            ? supabase.from("profiles").select("id, handle, display_name, avatar_url").in("id", userIds)
            : Promise.resolve({ data: [] }),
        ]);
        if (!cancelled) {
          setMutedChats((chatProfs.data ?? []) as MiniProfile[]);
          setMutedAccounts((userProfs.data ?? []) as MiniProfile[]);
        }
      }

      if (!cancelled) setLoading(false);
    };

    void run();

    // Realtime Postgres updates for live panels
    let syncCh: ReturnType<typeof supabase.channel> | null = null;
    if (panel === "saved" || panel === "blocked" || panel === "muted") {
      syncCh = supabase.channel(`settings-panel-${panel}-${user.id}`);
      if (panel === "saved") {
        syncCh.on(
          "postgres_changes",
          { event: "*", schema: "public", table: "saved_posts", filter: `user_id=eq.${user.id}` },
          () => void run()
        );
      } else if (panel === "blocked") {
        syncCh.on(
          "postgres_changes",
          { event: "*", schema: "public", table: "blocks", filter: `blocker_id=eq.${user.id}` },
          () => void run()
        );
      } else if (panel === "muted") {
        syncCh
          .on(
            "postgres_changes",
            { event: "*", schema: "public", table: "muted_chats", filter: `owner_id=eq.${user.id}` },
            () => void run()
          )
          .on(
            "postgres_changes",
            { event: "*", schema: "public", table: "user_mutes", filter: `user_id=eq.${user.id}` },
            () => void run()
          );
      }
      syncCh.subscribe();
    }

    return () => {
      cancelled = true;
      if (syncCh) void supabase.removeChannel(syncCh);
    };
  }, [panel, user?.id]);

  const filteredPeople = people.filter(
    (p) =>
      !query ||
      p.handle.toLowerCase().includes(query.toLowerCase()) ||
      p.display_name.toLowerCase().includes(query.toLowerCase())
  );

  const unsaveFlick = async (postId: string, e: React.MouseEvent) => {
    e.stopPropagation();
    if (!user) return;
    await supabase.from("saved_posts").delete().eq("user_id", user.id).eq("post_id", postId);
    setPosts((ps) => ps.filter((p) => p.id !== postId));
    toast.success("Removed from Saved");
  };

  const unarchiveFlick = (postId: string, e: React.MouseEvent) => {
    e.stopPropagation();
    update({ archivedPosts: (prefs.archivedPosts ?? []).filter((id) => id !== postId) });
    setPosts((ps) => ps.filter((p) => p.id !== postId));
    toast.success("Restored to your profile");
  };

  const unblockPerson = async (id: string) => {
    if (!user) return;
    await supabase.from("blocks").delete().eq("blocker_id", user.id).eq("blocked_id", id);
    setPeople((ps) => ps.filter((p) => p.id !== id));
    toast.success("Unblocked");
  };

  const unmuteChat = async (peerId: string) => {
    if (!user) return;
    const prev = mutedChats;
    setMutedChats((cur) => cur.filter((p) => p.id !== peerId));
    setPeerMutedLocal(peerId, false, true);
    const { error } = await supabase
      .from("muted_chats")
      .delete()
      .eq("owner_id", user.id)
      .eq("peer_id", peerId);
    if (error) {
      setMutedChats(prev);
      setPeerMutedLocal(peerId, true, true);
      toast.error("Failed to unmute chat");
      return;
    }
    toast.success("Chat unmuted");
  };

  const unmuteAccount = async (targetId: string) => {
    if (!user) return;
    setMutedAccounts((prev) => prev.filter((p) => p.id !== targetId));
    setPeerMutedLocal(targetId, false, true);
    await unmuteUser(user.id, targetId);
    toast.success("Account unmuted");
  };

  const handleExportAccountData = async () => {
    if (!user) return;
    setExportingData(true);
    try {
      const res = await generateUserDataArchive(user.id);
      setExportLink({ url: res.downloadUrl, filename: res.filename });
      toast.success("Account archive ready to download");
    } catch {
      toast.error("Failed to prepare account archive");
    } finally {
      setExportingData(false);
    }
  };

  const toggleCloseFriend = async (id: string) => {
    if (!user) return;
    const prev = new Set(closeFriendIds);
    const optimistic = prev.has(id)
      ? [...prev].filter((x) => x !== id)
      : [...prev, id];
    setCloseFriendIds(optimistic);
    update({ closeFriends: optimistic });
    await toggleCloudCloseFriend(user.id, id);
  };

  const mapDmPrefToCloud = (v: "everyone" | "closeFriends" | "nobody"): PrivacySettings["dm_permission"] =>
    v === "closeFriends" ? "following" : v === "nobody" ? "none" : "everyone";

  const mapCloudDmToPref = (v?: PrivacySettings["dm_permission"]): "everyone" | "closeFriends" | "nobody" =>
    v === "following" ? "closeFriends" : v === "none" ? "nobody" : "everyone";

  const currentDmFrom = cloudPrivacy ? mapCloudDmToPref(cloudPrivacy.dm_permission) : prefs.dmFrom;
  const currentReadReceipts = cloudPrivacy ? Boolean(cloudPrivacy.read_receipts) : Boolean(prefs.readReceipts);
  const currentPrivateAccount = cloudPrivacy ? Boolean(cloudPrivacy.is_private) : Boolean(prefs.privateAccount);

  const toggleHideStory = (id: string) => {
    const set = new Set(prefs.hiddenStoryUsers || []);
    if (set.has(id)) {
      set.delete(id);
      toast.success("Story unhidden for this user");
    } else {
      set.add(id);
      toast.success("Story hidden from this user");
    }
    update({ hiddenStoryUsers: [...set] });
  };

  const savePin = () => {
    if (pinDraft.length !== 4 || !/^\d{4}$/.test(pinDraft)) {
      toast.error("Passcode must be exactly 4 digits");
      return;
    }
    update({ screenTimePin: pinDraft });
    setEditingPin(false);
    toast.success("Screen time passcode updated");
  };

  const redirectToFlick = (postId: string) => {
    onClose();
    navigate(`/?post=${postId}`);
  };

  const last7 = Object.keys(usage).sort().slice(-7);
  const peak = Math.max(1, ...last7.map((d) => usage[d] ?? 0));

  if (!panel) return null;

  return createPortal(
    <AnimatePresence>
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        className="fixed inset-0 z-[100] bg-black/60 backdrop-blur-md flex items-center justify-center p-0 md:p-6 select-none"
      >
        <motion.div
          initial={{ x: "100%", opacity: 0.8 }}
          animate={{ x: 0, opacity: 1 }}
          exit={{ x: "100%", opacity: 0 }}
          transition={{ type: "spring", stiffness: 340, damping: 32 }}
          className="w-full h-full md:max-w-xl md:h-[88vh] md:max-h-[850px] bg-background md:rounded-3xl border border-border shadow-2xl flex flex-col overflow-hidden"
        >
          {/* Header */}
          <header className="sticky top-0 z-10 bg-background/95 backdrop-blur border-b border-border px-4 py-3.5 flex items-center gap-3">
            <button
              onClick={onClose}
              className="p-1 rounded-full hover:bg-secondary transition text-muted-foreground hover:text-foreground"
              aria-label="Back"
            >
              <ArrowLeft className="w-5 h-5" />
            </button>
            <h1 className="font-display text-lg tracking-tight flex-1">{TITLES[panel]}</h1>
          </header>

          {/* Content Area */}
          <div className="flex-1 overflow-y-auto pb-12">
            {loading &&
              (panel === "saved" || panel === "archive" ? (
                <div className="p-4">
                  <ProfilePostsSkeleton count={3} />
                </div>
              ) : (
                <ListRowSkeleton count={5} />
              ))}

            {/* ===== 0. APPEARANCE (3 THEMES + DARK & LIGHT MODE) ===== */}
            {panel === "appearance" && (
              <div className="p-4 space-y-6">
                {/* UI Theme Picker: 3 Distinct Rebrand Themes */}
                <div className="space-y-3">
                  <div>
                    <h4 className="text-sm font-bold text-foreground">App Theme</h4>
                    <p className="text-xs text-muted-foreground mt-0.5">
                      Pick a layout &amp; brand style. Saved to your account across Web, Android, and Desktop.
                    </p>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {/* Theme 1: Flick Classic (Noir Lime) */}
                    <button
                      type="button"
                      onClick={() => {
                        setUiTheme("classic", { autoMode: true });
                        toast.success("Flick Classic theme enabled");
                      }}
                      className={`rounded-2xl border p-3.5 text-left transition cursor-pointer ${
                        uiTheme === "classic"
                          ? "border-snap ring-2 ring-snap/30 bg-card"
                          : "border-border bg-card/40 hover:bg-card/70"
                      }`}
                    >
                      <div className="h-28 rounded-xl bg-[#090a0c] border border-white/10 p-2.5 flex gap-2 mb-3 overflow-hidden">
                        <div className="w-8 rounded-lg bg-white/5 flex flex-col items-center py-1.5 gap-1.5">
                          <span className="w-3.5 h-3.5 rounded-full bg-[#c5e863]" />
                          <span className="w-3 h-1 rounded bg-white/25" />
                          <span className="w-3 h-1 rounded bg-white/15" />
                          <span className="w-3 h-1 rounded bg-white/15" />
                        </div>
                        <div className="flex-1 flex flex-col justify-between gap-1.5">
                          <div className="flex gap-1.5">
                            <span className="w-5 h-5 rounded-full bg-white/15 ring-1 ring-[#c5e863]" />
                            <span className="w-5 h-5 rounded-full bg-white/10 ring-1 ring-[#c5e863]/70" />
                            <span className="w-5 h-5 rounded-full bg-white/10" />
                          </div>
                          <div className="flex-1 rounded-lg bg-white/[0.06] p-1.5 space-y-1">
                            <div className="h-1.5 w-1/2 rounded bg-white/30" />
                            <div className="h-1.5 w-full rounded bg-white/15" />
                            <div className="h-5 w-full rounded bg-[#c5e863]/20 mt-1" />
                          </div>
                        </div>
                      </div>
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="text-sm font-bold text-foreground">Flick Classic</div>
                          <div className="text-[11px] text-muted-foreground mt-0.5">
                            Noir timeline · Lime accents
                          </div>
                        </div>
                        {uiTheme === "classic" && (
                          <Check className="w-4 h-4 text-snap shrink-0 mt-0.5" />
                        )}
                      </div>
                    </button>

                    {/* Theme 2: Studio (Deep Forest Emerald & Obsidian Gallery) */}
                    <button
                      type="button"
                      onClick={() => {
                        setUiTheme("studio", { autoMode: true });
                        toast.success("Studio theme enabled");
                      }}
                      className={`rounded-2xl border p-3.5 text-left transition cursor-pointer ${
                        uiTheme === "studio"
                          ? "border-snap ring-2 ring-snap/30 bg-card"
                          : "border-border bg-card/40 hover:bg-card/70"
                      }`}
                    >
                      <div className="h-28 rounded-xl bg-[#050907] border border-emerald-500/20 p-2 flex gap-2 mb-3 overflow-hidden shadow-inner">
                        <div className="w-11 rounded-lg bg-[#07100c] border border-emerald-500/15 p-1.5 flex flex-col items-center gap-1">
                          <span className="w-5 h-5 rounded-full bg-gradient-to-tr from-[#065f46] via-[#10b981] to-[#34d399] p-[1.5px]">
                            <span className="block w-full h-full rounded-full bg-[#0c1611]" />
                          </span>
                          <span className="w-6 h-1 rounded bg-emerald-200/35" />
                          <span className="w-full h-1 rounded bg-emerald-500/20 mt-1" />
                          <span className="w-full h-1 rounded bg-emerald-500/15" />
                          <span className="w-full h-1 rounded bg-emerald-500/15" />
                        </div>
                        <div className="flex-1 flex flex-col gap-1.5">
                          <div className="flex items-center justify-between gap-1">
                            <span className="h-2.5 flex-1 rounded-full bg-[#0c1611] border border-emerald-500/15" />
                            <span className="h-2.5 w-8 rounded-full bg-gradient-to-r from-[#064e3b] via-[#047857] to-[#10b981]" />
                          </div>
                          <div className="flex gap-1">
                            <span className="w-4 h-4 rounded-full bg-gradient-to-tr from-[#065f46] to-[#34d399] p-[1.5px]">
                              <span className="block w-full h-full rounded-full bg-[#050907]" />
                            </span>
                            <span className="w-4 h-4 rounded-full bg-gradient-to-tr from-[#065f46] to-[#34d399] p-[1.5px]">
                              <span className="block w-full h-full rounded-full bg-[#050907]" />
                            </span>
                            <span className="w-4 h-4 rounded-full bg-gradient-to-tr from-[#065f46] to-[#34d399] p-[1.5px]">
                              <span className="block w-full h-full rounded-full bg-[#050907]" />
                            </span>
                          </div>
                          <div className="flex-1 grid grid-cols-2 gap-1.5">
                            <div className="rounded-lg bg-[#0c1611] border border-emerald-500/15 p-1 flex flex-col gap-1">
                              <div className="flex-1 rounded bg-emerald-900/50" />
                              <span className="h-1 w-2/3 rounded bg-emerald-300/25" />
                            </div>
                            <div className="rounded-lg bg-[#0c1611] border border-emerald-500/15 p-1 flex flex-col gap-1">
                              <div className="flex-1 rounded bg-emerald-800/40" />
                              <span className="h-1 w-2/3 rounded bg-emerald-300/25" />
                            </div>
                          </div>
                        </div>
                      </div>
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="text-sm font-bold text-foreground">Studio</div>
                          <div className="text-[11px] text-muted-foreground mt-0.5">
                            Dark green &amp; black · Gallery grid
                          </div>
                        </div>
                        {uiTheme === "studio" && (
                          <Check className="w-4 h-4 text-snap shrink-0 mt-0.5" />
                        )}
                      </div>
                    </button>

                    {/* Theme 3: Scrapbook (Warm Kraft Paper & Cobalt Ink) */}
                    <button
                      type="button"
                      onClick={() => {
                        setUiTheme("scrapbook", { autoMode: true });
                        toast.success("Scrapbook theme enabled");
                      }}
                      className={`rounded-2xl border p-3.5 text-left transition cursor-pointer ${
                        uiTheme === "scrapbook"
                          ? "border-snap ring-2 ring-snap/30 bg-card"
                          : "border-border bg-card/40 hover:bg-card/70"
                      }`}
                    >
                      <div className="h-28 rounded-xl bg-[#f3ebdc] border border-[#d2c2a8] shadow-[0_2px_0_rgba(31,27,22,0.16)] p-2.5 flex flex-col justify-between mb-3 overflow-hidden relative">
                        <span className="absolute top-1.5 right-3 w-10 h-2.5 -rotate-6 rounded-[2px] bg-[#eab308]/80 border border-[#a16207]/25" />
                        <div className="pt-0.5 scale-[0.82] origin-left">
                          <ScrapbookLogo compact />
                        </div>
                        <div className="rounded-lg bg-[#fffdf8] border border-[#d2c2a8] shadow-[2px_2px_0_rgba(31,27,22,0.14)] p-1.5 flex items-center justify-between -rotate-[0.8deg]">
                          <div className="space-y-1 flex-1 pr-2">
                            <div className="h-1.5 w-2/3 rounded bg-[#1f1b16]" />
                            <div className="h-1.5 w-full rounded bg-[#1f1b16]/25" />
                          </div>
                          <span className="h-4 px-1.5 rounded bg-[#1d4ed8] text-[7px] font-bold text-white grid place-items-center">
                            NOTE
                          </span>
                        </div>
                      </div>
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="text-sm font-bold text-foreground">Scrapbook</div>
                          <div className="text-[11px] text-muted-foreground mt-0.5">
                            Lined paper · Cutout tiles &amp; tape
                          </div>
                        </div>
                        {uiTheme === "scrapbook" && (
                          <Check className="w-4 h-4 text-snap shrink-0 mt-0.5" />
                        )}
                      </div>
                    </button>

                    {/* Theme 4: Graffiti (Asphalt Wall, Throw-Up Logo & Spray-Paint Art) */}
                    <button
                      type="button"
                      onClick={() => {
                        setUiTheme("graffiti", { autoMode: true });
                        toast.success("Graffiti theme enabled");
                      }}
                      className={`rounded-2xl border p-3.5 text-left transition cursor-pointer ${
                        uiTheme === "graffiti"
                          ? "border-snap ring-2 ring-snap/30 bg-card"
                          : "border-border bg-card/40 hover:bg-card/70"
                      }`}
                    >
                      <div className="h-28 rounded-xl bg-[#111116] border-2 border-[#070709] shadow-[3px_3px_0_#ff3e9d] p-2.5 flex flex-col justify-between mb-3 overflow-hidden relative">
                        <span className="absolute -top-4 -left-4 w-20 h-20 rounded-full bg-[#ff6a1a]/30 blur-xl" />
                        <span className="absolute -top-4 -right-2 w-20 h-20 rounded-full bg-[#ff3e9d]/35 blur-xl" />
                        <GraffitiArrowDecal className="absolute top-1 right-1 w-10 h-7 rotate-12 opacity-90" />
                        <GraffitiSprayCanDecal className="absolute -bottom-2 right-1.5 w-8 h-12 -rotate-12 opacity-95" />
                        <div className="relative z-10 pt-2 pl-1 scale-[0.8] origin-left">
                          <GraffitiLogo compact />
                        </div>
                        <div className="relative z-10 flex items-center gap-1.5">
                          <span className="px-1.5 py-0.5 rounded bg-[#84f526] text-[#070709] border border-[#070709] shadow-[2px_2px_0_#ff3e9d] text-[8px] font-black tracking-wider uppercase -rotate-1">
                            TAG IT
                          </span>
                          <span className="px-1.5 py-0.5 rounded bg-[#ff6a1a] text-[#070709] border border-[#070709] text-[8px] font-black tracking-wider uppercase rotate-2">
                            STREET
                          </span>
                        </div>
                      </div>
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="text-sm font-bold text-foreground">Graffiti</div>
                          <div className="text-[11px] text-muted-foreground mt-0.5">
                            Throw-up fonts · Spray art &amp; brick
                          </div>
                        </div>
                        {uiTheme === "graffiti" && (
                          <Check className="w-4 h-4 text-snap shrink-0 mt-0.5" />
                        )}
                      </div>
                    </button>
                  </div>
                </div>

                {/* Color Mode Picker: Dark / Light */}
                <div className="space-y-3 pt-4 border-t border-border">
                  <div>
                    <h4 className="text-sm font-bold text-foreground">Color Mode</h4>
                    <p className="text-xs text-muted-foreground mt-0.5">
                      Use either theme in dark or light mode anytime.
                    </p>
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <button
                      type="button"
                      onClick={() => {
                        setThemeMode("dark");
                        toast.success("Dark mode enabled");
                      }}
                      className={`rounded-2xl border p-3 text-left transition cursor-pointer flex items-center justify-between gap-2 ${
                        themeMode === "dark"
                          ? "border-snap ring-2 ring-snap/30 bg-card"
                          : "border-border bg-card/40 hover:bg-card/70"
                      }`}
                    >
                      <span className="flex items-center gap-2 text-sm font-semibold text-foreground">
                        <Moon className="w-4 h-4 text-snap" /> Dark
                      </span>
                      {themeMode === "dark" && <Check className="w-4 h-4 text-snap" />}
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setThemeMode("light");
                        toast.success("Light mode enabled");
                      }}
                      className={`rounded-2xl border p-3 text-left transition cursor-pointer flex items-center justify-between gap-2 ${
                        themeMode === "light"
                          ? "border-snap ring-2 ring-snap/30 bg-card"
                          : "border-border bg-card/40 hover:bg-card/70"
                      }`}
                    >
                      <span className="flex items-center gap-2 text-sm font-semibold text-foreground">
                        <Sun className="w-4 h-4 text-snap" /> Light
                      </span>
                      {themeMode === "light" && <Check className="w-4 h-4 text-snap" />}
                    </button>
                  </div>
                </div>
              </div>
            )}

            {/* ===== 1. SAVED FLICKS ===== */}
            {panel === "saved" && !loading && (
              <div>
                {posts.length === 0 ? (
                  <div className="p-12 text-center text-muted-foreground">
                    <Bookmark className="w-10 h-10 mx-auto mb-3 opacity-30 text-snap" />
                    <p className="text-sm font-semibold text-foreground">No saved flicks yet</p>
                    <p className="text-xs text-muted-foreground mt-1">
                      Tap the bookmark icon on any flick to keep it in your collection.
                    </p>
                  </div>
                ) : (
                  <ul className="divide-y divide-border">
                    {posts.map((p) => {
                      const thumb = p.image_url || (p.media_type === "image" ? p.media_url : null);
                      const isVideo = p.media_type === "video";
                      return (
                        <li
                          key={p.id}
                          onClick={() => redirectToFlick(p.id)}
                          className="p-4 hover:bg-secondary/40 cursor-pointer transition flex gap-3.5 items-start group"
                        >
                          {/* Media Preview or Icon */}
                          <div className="w-16 h-16 rounded-2xl bg-secondary overflow-hidden shrink-0 grid place-items-center relative border border-border">
                            {thumb ? (
                              <img src={thumb} alt="" className="w-full h-full object-cover group-hover:scale-105 transition" />
                            ) : isVideo && p.media_url ? (
                              <video src={p.media_url} className="w-full h-full object-cover" muted />
                            ) : (
                              <Bookmark className="w-6 h-6 text-snap" />
                            )}
                          </div>

                          {/* Author & Content details */}
                          <div className="flex-1 min-w-0">
                            <div className="flex items-center gap-2 mb-1">
                              <Avatar url={p.author?.avatar_url} name={p.author?.display_name} size={22} />
                              <span className="text-xs font-semibold truncate text-foreground">
                                {p.author?.display_name || "Creator"}
                              </span>
                              <span className="text-[11px] text-muted-foreground truncate">
                                @{p.author?.handle || "user"}
                              </span>
                            </div>
                            <p className="text-sm text-foreground/90 line-clamp-2 leading-relaxed">
                              {p.content || (thumb ? "(Photo flick)" : isVideo ? "(Video reel)" : "(Flick)")}
                            </p>
                            <div className="flex items-center gap-3 mt-2 text-[11px] text-muted-foreground">
                              <span>{new Date(p.created_at).toLocaleDateString()}</span>
                              <span className="text-snap font-medium flex items-center gap-1 group-hover:underline">
                                View flick <ExternalLink className="w-3 h-3" />
                              </span>
                            </div>
                          </div>

                          {/* Remove button */}
                          <button
                            onClick={(e) => unsaveFlick(p.id, e)}
                            className="p-2 rounded-full hover:bg-destructive/20 hover:text-destructive text-muted-foreground transition"
                            title="Remove from saved"
                          >
                            <Bookmark className="w-4 h-4 fill-current text-snap" />
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            )}

            {/* ===== 2. ARCHIVE ===== */}
            {panel === "archive" && !loading && (
              <div>
                <p className="px-4 py-3 text-xs text-muted-foreground bg-secondary/30 border-b border-border">
                  Archived flicks stay hidden from your profile grid until you choose to restore them.
                </p>
                {posts.length === 0 ? (
                  <p className="p-10 text-center text-sm text-muted-foreground">No archived flicks.</p>
                ) : (
                  <ul className="divide-y divide-border">
                    {posts.map((p) => (
                      <li key={p.id} className="p-4 flex items-center gap-3 hover:bg-secondary/30 transition">
                        <div className="w-12 h-12 rounded-xl bg-secondary overflow-hidden shrink-0">
                          {p.image_url || p.media_url ? (
                            <img src={p.image_url || p.media_url!} alt="" className="w-full h-full object-cover" />
                          ) : (
                            <div className="w-full h-full grid place-items-center text-muted-foreground">Flick</div>
                          )}
                        </div>
                        <div className="flex-1 min-w-0">
                          <p className="text-sm line-clamp-2">{p.content || "(media flick)"}</p>
                          <span className="text-[11px] text-muted-foreground">
                            {new Date(p.created_at).toLocaleDateString()}
                          </span>
                        </div>
                        <button
                          onClick={(e) => unarchiveFlick(p.id, e)}
                          className="px-3 py-1.5 rounded-full border border-border text-xs flex items-center gap-1.5 hover:bg-secondary transition"
                        >
                          <RotateCcw className="w-3.5 h-3.5" /> Restore
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}

            {/* ===== 2.5 CREATOR INSIGHTS & ACTIVITY ===== */}
            {(panel === "insights" || panel === "activity") && !loading && (
              <div className="p-4 space-y-4">
                <div className="card-glass rounded-2xl p-4 border border-emerald-500/30 bg-gradient-to-r from-emerald-950/30 to-background flex items-center justify-between">
                  <div>
                    <div className="text-sm font-bold flex items-center gap-2">
                      <BarChart3 className="w-4 h-4 text-emerald-400" />
                      <span>Creator Insights Hub</span>
                    </div>
                    <div className="text-xs text-muted-foreground mt-0.5">
                      Flicks views, engagement trends & activity heatmaps
                    </div>
                  </div>
                  <button
                    onClick={() => {
                      onClose();
                      navigate("/creator-insights");
                    }}
                    className="px-3.5 py-1.5 rounded-xl bg-emerald-500 text-black text-xs font-bold shadow-md shadow-emerald-500/20 hover:bg-emerald-400 transition shrink-0"
                  >
                    Open Dashboard →
                  </button>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div className="rounded-2xl border border-border bg-card/60 p-4">
                    <div className="text-xs text-muted-foreground">Published Flicks</div>
                    <div className="font-display text-2xl font-bold mt-1 text-foreground">{counts.flicks}</div>
                  </div>
                  <div className="rounded-2xl border border-border bg-card/60 p-4">
                    <div className="text-xs text-muted-foreground">Likes Received</div>
                    <div className="font-display text-2xl font-bold mt-1 text-emerald-400">{counts.likesGot}</div>
                  </div>
                  <div className="rounded-2xl border border-border bg-card/60 p-4">
                    <div className="text-xs text-muted-foreground">Comments on Flicks</div>
                    <div className="font-display text-2xl font-bold mt-1 text-blue-400">{counts.commentsGot}</div>
                  </div>
                  <div className="rounded-2xl border border-border bg-card/60 p-4">
                    <div className="text-xs text-muted-foreground">Reshares Received</div>
                    <div className="font-display text-2xl font-bold mt-1 text-snap">{counts.resharesGot}</div>
                  </div>
                </div>

                <button
                  onClick={() => {
                    onClose();
                    navigate("/creator-insights");
                  }}
                  className="w-full py-3 rounded-2xl bg-secondary hover:bg-secondary/80 border border-border text-xs font-bold text-foreground flex items-center justify-center gap-2 transition"
                >
                  <BarChart3 className="w-4 h-4 text-snap" />
                  <span>Open Full Insights</span>
                </button>
              </div>
            )}

            {/* ===== 3. TIME MANAGEMENT ===== */}
            {panel === "time" && (
              <div className="p-4 space-y-4">
                <div className="grid grid-cols-2 gap-3">
                  <div className="rounded-2xl border border-border bg-card/60 p-4">
                    <Clock className="w-5 h-5 mb-2 text-snap" />
                    <div className="font-display text-3xl font-bold">{formatDuration(todaySeconds())}</div>
                    <div className="text-xs text-muted-foreground">Time spent today</div>
                  </div>
                  <div className="rounded-2xl border border-border bg-card/60 p-4">
                    <Clock className="w-5 h-5 mb-2 text-muted-foreground" />
                    <div className="font-display text-3xl font-bold">{formatDuration(weekAverageSeconds())}</div>
                    <div className="text-xs text-muted-foreground">Daily average (7 days)</div>
                  </div>
                </div>

                {/* 7-day Bar Chart */}
                <div className="rounded-2xl border border-border bg-card/60 p-4">
                  <div className="text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-3">
                    Activity statistics (Last 7 Days)
                  </div>
                  <div className="flex items-end gap-2 h-28 pt-2">
                    {last7.length === 0 ? (
                      <p className="text-sm text-muted-foreground">Start using Flick to track statistics.</p>
                    ) : (
                      last7.map((d) => {
                        const sec = usage[d] ?? 0;
                        const heightPct = Math.max(8, (sec / peak) * 100);
                        return (
                          <div key={d} className="flex-1 flex flex-col items-center gap-1.5">
                            <span className="text-[10px] font-mono text-muted-foreground">{Math.round(sec / 60)}m</span>
                            <div className="w-full bg-secondary/80 rounded-t-lg overflow-hidden h-20 flex items-end">
                              <div
                                className="w-full bg-snap rounded-t-lg transition-all duration-500 shadow-[0_0_10px_rgba(197,232,99,0.5)]"
                                style={{ height: `${heightPct}%` }}
                              />
                            </div>
                            <span className="text-[9px] uppercase tracking-wider text-muted-foreground">
                              {new Date(d).toLocaleDateString(undefined, { weekday: "narrow" })}
                            </span>
                          </div>
                        );
                      })
                    )}
                  </div>
                </div>

                {/* Daily limit slider */}
                <div className="rounded-2xl border border-border bg-card/60 p-4 space-y-3">
                  <div className="flex items-center justify-between">
                    <div>
                      <div className="text-sm font-semibold">Daily Limit Reminder</div>
                      <div className="text-xs text-muted-foreground">TikTok-style lockout when exceeded</div>
                    </div>
                    <span className="text-sm font-mono font-bold text-snap">
                      {prefs.dailyLimitMin > 0 ? `${prefs.dailyLimitMin} mins` : "Off"}
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={180}
                    step={15}
                    value={prefs.dailyLimitMin}
                    onChange={(e) => update({ dailyLimitMin: Number(e.target.value) })}
                    className="w-full accent-[hsl(var(--snap))]"
                  />
                  <div className="flex justify-between text-[10px] text-muted-foreground font-mono">
                    <span>Off</span>
                    <span>30m</span>
                    <span>1h</span>
                    <span>1h 30m</span>
                    <span>2h</span>
                    <span>3h</span>
                  </div>
                </div>

                {/* PIN Code Configuration */}
                <div className="rounded-2xl border border-border bg-card/60 p-4 space-y-3">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <KeyRound className="w-4 h-4 text-snap" />
                      <div>
                        <div className="text-sm font-semibold">Screen Time Passcode</div>
                        <div className="text-xs text-muted-foreground">Default passcode is 1234</div>
                      </div>
                    </div>
                    <button
                      onClick={() => setEditingPin(!editingPin)}
                      className="text-xs text-snap font-semibold hover:underline"
                    >
                      {editingPin ? "Cancel" : "Change PIN"}
                    </button>
                  </div>

                  {editingPin ? (
                    <div className="flex items-center gap-2 pt-2">
                      <input
                        type="password"
                        maxLength={4}
                        value={pinDraft}
                        onChange={(e) => setPinDraft(e.target.value.replace(/\D/g, ""))}
                        placeholder="1234"
                        className="bg-secondary px-3 py-2 rounded-xl text-center font-mono text-lg tracking-widest w-28 border border-border focus:outline-none focus:border-snap"
                      />
                      <button
                        onClick={savePin}
                        className="bg-snap text-snap-foreground rounded-xl px-4 py-2 font-bold text-xs"
                      >
                        Save PIN
                      </button>
                    </div>
                  ) : (
                    <div className="flex items-center justify-between text-xs text-muted-foreground pt-1">
                      <span>Active Passcode:</span>
                      <span className="font-mono font-bold text-foreground tracking-widest">
                        {prefs.screenTimePin ? "••••" : "1234"}
                      </span>
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* ===== 4. NOTIFICATIONS ===== */}
            {panel === "notifications" && (
              <div className="p-4 space-y-3">
                <div className="rounded-2xl border border-border bg-card/60 p-4 mb-2 flex items-center justify-between gap-3">
                  <div className="flex-1">
                    <div className="text-sm font-semibold flex items-center gap-2">
                      <Volume2 className="w-4 h-4 text-snap" />
                      <span>Notification Chime</span>
                    </div>
                    <div className="text-xs text-muted-foreground mt-0.5">
                      Play sound when receiving new messages, reactions, or calls.
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <input
                      type="checkbox"
                      checked={soundEffectEnabled}
                      onChange={(e) => {
                        const val = e.target.checked;
                        setSoundEffectEnabled(val);
                        soundEngine.setSoundEnabled(val);
                        toast.success(
                          val ? "Sound effects turned on" : "Sound effects turned off"
                        );
                      }}
                      className="w-5 h-5 accent-[hsl(var(--snap))] rounded cursor-pointer"
                    />
                  </div>
                </div>

                <div className="rounded-2xl border border-border bg-card/60 p-4 mb-2 flex items-center justify-between">
                  <div>
                    <div className="text-sm font-semibold flex items-center gap-2">
                      <Volume2 className="w-4 h-4 text-snap" />
                      <span>Voice Readouts & Spoken Notifications</span>
                    </div>
                    <div className="text-xs text-muted-foreground mt-0.5">
                      Speaks news headlines and creator flick updates (e.g. &ldquo;Jessy Jay posted: [flick summary]&rdquo;). You can toggle this off anytime.
                    </div>
                  </div>
                  <input
                    type="checkbox"
                    checked={voiceEnabled}
                    onChange={(e) => {
                      setVoiceEnabled(e.target.checked);
                      notificationAudio.setVoiceEnabled(e.target.checked);
                      toast.success(
                        e.target.checked ? "Voice readouts enabled" : "Voice readouts muted"
                      );
                    }}
                    className="w-5 h-5 accent-[hsl(var(--snap))] rounded cursor-pointer"
                  />
                </div>

                {[
                  { key: "notificationsDMs" as const, label: "Direct Messages & Chats", sub: "Notifications when flickers send you a message" },
                  { key: "typingPushAlerts" as const, label: "Typing Activity Alerts", sub: "Get subtle real-time alerts when someone starts typing or stops without sending" },
                  { key: "showMessagePreviewInPush" as const, label: "Show sender name in push alerts", sub: "Off by default for privacy — message text is never stored by push services" },
                  { key: "notificationsLikes" as const, label: "Likes & Reactions", sub: "Alerts when someone likes or reacts to your flick" },
                  { key: "notificationsFlickers" as const, label: "New Flickers", sub: "When new creators follow and join your audience" },
                  { key: "notificationsComments" as const, label: "Comments & Replies", sub: "Discussions and replies on your content" },
                  { key: "notificationsStories" as const, label: "Stories from Flickers", sub: "When people you follow share 24h stories" },
                  { key: "newsPopups" as const, label: "News Wire Updates", sub: "Receive headlines and alerts from News Wire" },
                  { key: "newsBreakingAlerts" as const, label: "Breaking News Alerts", sub: "High-priority breaking updates from News Wire" },
                  { key: "newsCreatorVideoAlerts" as const, label: "Followed Creator Videos", sub: "Alerts when creators you follow share new videos" },
                  { key: "newsTrendingAlerts" as const, label: "Trending Video Updates", sub: "Occasional highlights from trending News Wire videos" },
                ].map((item) => (
                  <label key={item.key} className="flex items-center gap-3 rounded-2xl border border-border bg-card/40 p-4 cursor-pointer hover:bg-card/60 transition">
                    <div className="flex-1">
                      <div className="text-sm font-semibold">{item.label}</div>
                      <div className="text-xs text-muted-foreground">{item.sub}</div>
                    </div>
                    <input
                      type="checkbox"
                      checked={Boolean(prefs[item.key])}
                      onChange={(e) => update({ [item.key]: e.target.checked })}
                      className="w-5 h-5 accent-[hsl(var(--snap))] rounded cursor-pointer"
                    />
                  </label>
                ))}
              </div>
            )}

            {/* ===== 4B. CALLS & PERMISSIONS ===== */}
            {panel === "calls" && <CallSettingsPanel />}

            {/* ===== 4C. BACKGROUND ACTIVITY ===== */}
            {panel === "background" && <BackgroundActivityPanel />}

            {/* ===== 5. FLICK FOR TABLETS & PC ===== */}
            {panel === "tablet" && (
              <div className="p-4 space-y-4">
                <div className="rounded-2xl border border-border bg-card/60 p-4">
                  <div className="flex items-center gap-2 mb-2">
                    <Tablet className="w-5 h-5 text-snap" />
                    <div className="font-semibold text-sm">Tablet & Big Screen Experience</div>
                  </div>
                  <p className="text-xs text-muted-foreground leading-relaxed">
                    Optimized for iPad, Android tablets, laptops, and foldables. Seamlessly adapts between single column touch and wide dual-column views.
                  </p>
                </div>

                <label className="flex items-center gap-3 rounded-2xl border border-border bg-card/40 p-4 cursor-pointer">
                  <div className="flex-1">
                    <div className="text-sm font-semibold">Adaptive Split-Screen Layout</div>
                    <div className="text-xs text-muted-foreground">Feed and suggestions side-by-side on wide screens</div>
                  </div>
                  <input
                    type="checkbox"
                    checked={Boolean(prefs.tabletAdaptiveLayout)}
                    onChange={(e) => update({ tabletAdaptiveLayout: e.target.checked })}
                    className="w-5 h-5 accent-[hsl(var(--snap))]"
                  />
                </label>

                <div className="rounded-2xl border border-border bg-card/40 p-4 space-y-2">
                  <div className="text-xs uppercase tracking-wider text-muted-foreground font-semibold mb-2">
                    Keyboard Shortcuts (Laptop & Tablet Keyboard)
                  </div>
                  <div className="grid grid-cols-2 gap-2 text-xs">
                    <div className="flex justify-between p-2 rounded-xl bg-secondary/50 font-mono">
                      <span>Next / Prev Flick</span>
                      <span className="font-bold text-snap">J / K</span>
                    </div>
                    <div className="flex justify-between p-2 rounded-xl bg-secondary/50 font-mono">
                      <span>Like Flick</span>
                      <span className="font-bold text-snap">L</span>
                    </div>
                    <div className="flex justify-between p-2 rounded-xl bg-secondary/50 font-mono">
                      <span>Save to Collection</span>
                      <span className="font-bold text-snap">S</span>
                    </div>
                    <div className="flex justify-between p-2 rounded-xl bg-secondary/50 font-mono">
                      <span>Open DMs</span>
                      <span className="font-bold text-snap">M</span>
                    </div>
                    <div className="flex justify-between p-2 rounded-xl bg-secondary/50 font-mono">
                      <span>Quick Search</span>
                      <span className="font-bold text-snap">/</span>
                    </div>
                    <div className="flex justify-between p-2 rounded-xl bg-secondary/50 font-mono">
                      <span>Close Modals</span>
                      <span className="font-bold text-snap">Esc</span>
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* ===== 6. HIDE STORY FROM ===== */}
            {panel === "hideStory" && !loading && (
              <div>
                <p className="px-4 py-3 text-xs text-muted-foreground bg-secondary/30 border-b border-border">
                  Choose specific accounts who cannot view your 24h stories.
                </p>
                <div className="p-3">
                  <div className="flex items-center gap-2 bg-secondary rounded-xl px-3 py-2">
                    <Search className="w-4 h-4 text-muted-foreground" />
                    <input
                      value={query}
                      onChange={(e) => setQuery(e.target.value)}
                      placeholder="Search accounts"
                      className="bg-transparent text-sm flex-1 focus:outline-none"
                    />
                  </div>
                </div>

                <ul className="divide-y divide-border">
                  {filteredPeople.map((p) => {
                    const isHidden = (prefs.hiddenStoryUsers || []).includes(p.id);
                    return (
                      <li key={p.id} className="p-3.5 flex items-center gap-3 hover:bg-secondary/30 transition">
                        <Avatar url={p.avatar_url} name={p.display_name} size={40} />
                        <div className="flex-1 min-w-0">
                          <div className="text-sm font-semibold truncate">{p.display_name}</div>
                          <div className="text-xs text-muted-foreground truncate">@{p.handle}</div>
                        </div>
                        <button
                          onClick={() => toggleHideStory(p.id)}
                          className={`text-xs px-3.5 py-1.5 rounded-full border transition font-medium ${
                            isHidden
                              ? "bg-destructive text-destructive-foreground border-transparent"
                              : "border-border hover:bg-secondary"
                          }`}
                        >
                          {isHidden ? (
                            <span className="flex items-center gap-1">
                              <EyeOff className="w-3.5 h-3.5" /> Hidden
                            </span>
                          ) : (
                            "Hide Story"
                          )}
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </div>
            )}

            {/* ===== 7. MESSAGES AND STORY REPLIES ===== */}
            {panel === "messages" && (
              <div className="p-4 space-y-4">
                {/* DMs */}
                <div className="rounded-2xl border border-border bg-card/60 p-4 space-y-2">
                  <div className="text-sm font-semibold">Who can message you</div>
                  <div className="text-xs text-muted-foreground mb-3">Controls message requests in your inbox</div>
                  <div className="flex flex-wrap gap-2">
                    {(["everyone", "closeFriends", "nobody"] as const).map((o) => (
                      <button
                        key={o}
                        onClick={() => {
                          update({ dmFrom: o });
                          if (user) {
                            void updatePrivacySettings(user.id, { dm_permission: mapDmPrefToCloud(o) });
                          }
                        }}
                        className={`px-3.5 py-2 rounded-xl text-xs border font-medium transition ${
                          currentDmFrom === o
                            ? "bg-snap text-snap-foreground border-transparent shadow-[0_0_12px_rgba(197,232,99,0.4)]"
                            : "border-border hover:bg-secondary"
                        }`}
                      >
                        {o === "closeFriends" ? "Following Only" : o === "everyone" ? "Everyone" : "Nobody"}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Story replies */}
                <div className="rounded-2xl border border-border bg-card/60 p-4 space-y-2">
                  <div className="text-sm font-semibold">Story Replies & Reactions</div>
                  <div className="text-xs text-muted-foreground mb-3">Allow reactions and replies sent directly to DMs</div>
                  <div className="flex flex-wrap gap-2">
                    {(["everyone", "closeFriends", "off"] as const).map((o) => (
                      <button
                        key={o}
                        onClick={() => update({ storyRepliesFrom: o })}
                        className={`px-3.5 py-2 rounded-xl text-xs border font-medium transition ${
                          prefs.storyRepliesFrom === o
                            ? "bg-snap text-snap-foreground border-transparent shadow-[0_0_12px_rgba(197,232,99,0.4)]"
                            : "border-border hover:bg-secondary"
                        }`}
                      >
                        {o === "closeFriends" ? "Close Friends Only" : o === "everyone" ? "Allow for Everyone" : "Don't Allow"}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Read receipts & activity */}
                <label className="flex items-center gap-3 rounded-2xl border border-border bg-card/40 p-4 cursor-pointer">
                  <div className="flex-1">
                    <div className="text-sm font-semibold">Show Read Receipts</div>
                    <div className="text-xs text-muted-foreground">Turning this off also hides read ticks from others</div>
                  </div>
                  <input
                    type="checkbox"
                    checked={currentReadReceipts}
                    onChange={(e) => {
                      const val = e.target.checked;
                      update({ readReceipts: val });
                      if (user) {
                        void updatePrivacySettings(user.id, { read_receipts: val });
                      }
                    }}
                    className="w-5 h-5 accent-[hsl(var(--snap))]"
                  />
                </label>

                <label className="flex items-center gap-3 rounded-2xl border border-border bg-card/40 p-4 cursor-pointer">
                  <div className="flex-1">
                    <div className="text-sm font-semibold">Show Activity Status</div>
                    <div className="text-xs text-muted-foreground">Let people you follow see when you are active</div>
                  </div>
                  <input
                    type="checkbox"
                    checked={onlinePrivacy}
                    onChange={(e) => {
                      const val = e.target.checked;
                      setOnlinePrivacy(val);
                      setOnlinePrivacyEnabled(val);
                      update({ showActivityStatus: val });
                      if (user) {
                        void updatePrivacySettings(user.id, { show_chat_presence: val });
                      }
                      toast.success(
                        val ? "Activity status visible" : "Activity status hidden"
                      );
                    }}
                    className="w-5 h-5 accent-[hsl(var(--snap))]"
                  />
                </label>

                {/* Enter key behavior */}
                <div className="rounded-2xl border border-border bg-card/60 p-4 space-y-2">
                  <div className="text-sm font-semibold">Enter Key Behavior</div>
                  <div className="text-xs text-muted-foreground mb-3">
                    Choose whether pressing Enter sends your message or adds a new line
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {([
                      { id: "send" as const, label: "Enter to send" },
                      { id: "newline" as const, label: "Enter for a new line" },
                    ]).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => {
                          update({ enterKeyMode: opt.id });
                          toast.success(
                            opt.id === "send"
                              ? "Press Enter to send messages"
                              : "Press Enter for a new line (Ctrl+Enter to send)"
                          );
                        }}
                        className={`px-3.5 py-2 rounded-xl text-xs border font-medium transition cursor-pointer ${
                          (prefs.enterKeyMode || "send") === opt.id
                            ? "bg-snap text-snap-foreground border-transparent shadow-[0_0_12px_rgba(197,232,99,0.4)]"
                            : "border-border hover:bg-secondary"
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Typing activity alerts */}
                <label className="flex items-center gap-3 rounded-2xl border border-border bg-card/40 p-4 cursor-pointer">
                  <div className="flex-1">
                    <div className="text-sm font-semibold">Typing Activity Alerts</div>
                    <div className="text-xs text-muted-foreground">
                      Receive alerts when someone is typing or paused without sending
                    </div>
                  </div>
                  <input
                    type="checkbox"
                    checked={Boolean(prefs.typingPushAlerts)}
                    onChange={(e) => {
                      const val = e.target.checked;
                      update({ typingPushAlerts: val });
                      toast.success(val ? "Typing alerts enabled" : "Typing alerts muted");
                    }}
                    className="w-5 h-5 accent-[hsl(var(--snap))]"
                  />
                </label>

                {/* Media auto-download */}
                <label className="flex items-center gap-3 rounded-2xl border border-border bg-card/40 p-4 cursor-pointer">
                  <div className="flex-1">
                    <div className="text-sm font-semibold">Auto-Download Chat Media</div>
                    <div className="text-xs text-muted-foreground">
                      Automatically load photos, videos, and voice notes when you open a chat
                    </div>
                  </div>
                  <input
                    type="checkbox"
                    checked={prefs.mediaAutoDownload !== false}
                    onChange={(e) => {
                      update({ mediaAutoDownload: e.target.checked });
                    }}
                    className="w-5 h-5 accent-[hsl(var(--snap))]"
                  />
                </label>

                {/* Default voice note playback speed */}
                <div className="rounded-2xl border border-border bg-card/60 p-4 space-y-2">
                  <div className="text-sm font-semibold">Voice Note Playback Speed</div>
                  <div className="text-xs text-muted-foreground mb-3">
                    Default speed when playing voice notes in any chat
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {([1, 1.25, 1.5, 2] as const).map((spd) => (
                      <button
                        key={spd}
                        type="button"
                        onClick={() => update({ voicePlaybackSpeed: spd })}
                        className={`px-3.5 py-2 rounded-xl text-xs border font-medium transition cursor-pointer ${
                          (prefs.voicePlaybackSpeed || 1) === spd
                            ? "bg-snap text-snap-foreground border-transparent shadow-[0_0_12px_rgba(197,232,99,0.4)]"
                            : "border-border hover:bg-secondary"
                        }`}
                      >
                        {spd}x
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            )}

            {/* ===== 8. ACCOUNT PRIVACY ===== */}
            {panel === "privacy" && (
              <div className="p-4 space-y-3">
                <label className="flex items-center gap-3 rounded-2xl border border-border bg-card/40 p-4 cursor-pointer">
                  <div className="flex-1">
                    <div className="text-sm font-semibold">Private Account</div>
                    <div className="text-xs text-muted-foreground mt-0.5">
                      Only approved people can see your flicks and stories.
                    </div>
                  </div>
                  <input
                    type="checkbox"
                    checked={currentPrivateAccount}
                    onChange={(e) => {
                      const val = e.target.checked;
                      update({ privateAccount: val });
                      if (user) {
                        void updatePrivacySettings(user.id, { is_private: val });
                      }
                    }}
                    className="w-5 h-5 accent-[hsl(var(--snap))]"
                  />
                </label>

                {[
                  {
                    key: "allowTags" as const,
                    label: "Allow Tags & Mentions",
                    sub: "Allow other creators to mention you in their flicks.",
                  },
                  {
                    key: "autoShareOnPost" as const,
                    label: "Quick Share Sheet on Post",
                    sub: "Automatically pop open share links right after publishing a flick.",
                  },
                ].map((t) => (
                  <label key={t.key} className="flex items-center gap-3 rounded-2xl border border-border bg-card/40 p-4 cursor-pointer">
                    <div className="flex-1">
                      <div className="text-sm font-semibold">{t.label}</div>
                      <div className="text-xs text-muted-foreground mt-0.5">{t.sub}</div>
                    </div>
                    <input
                      type="checkbox"
                      checked={Boolean(prefs[t.key])}
                      onChange={(e) => update({ [t.key]: e.target.checked })}
                      className="w-5 h-5 accent-[hsl(var(--snap))]"
                    />
                  </label>
                ))}

                {/* WhatsApp-style Online Presence Indicator Toggle (synced with Privacy Center) */}
                <label className="flex items-center gap-3 rounded-2xl border border-border bg-card/40 p-4 cursor-pointer hover:bg-card/60 transition">
                  <div className="flex-1">
                    <div className="text-sm font-semibold flex items-center gap-2">
                      <span className="w-2.5 h-2.5 rounded-full bg-emerald-400 animate-pulse" />
                      <span>Show Online Status</span>
                    </div>
                    <div className="text-xs text-muted-foreground mt-0.5">
                      Show green &lsquo;Online&rsquo; indicator when you have active internet connection and are in the app.
                    </div>
                  </div>
                  <input
                    type="checkbox"
                    checked={onlinePrivacy}
                    onChange={(e) => {
                      const val = e.target.checked;
                      setOnlinePrivacy(val);
                      setOnlinePrivacyEnabled(val);
                      update({ showActivityStatus: val });
                      if (user) {
                        void updatePrivacySettings(user.id, { show_chat_presence: val });
                      }
                      toast.success(
                        val ? "Online status visible to friends" : "Online status hidden (Always offline)"
                      );
                    }}
                    className="w-5 h-5 accent-[hsl(var(--snap))]"
                  />
                </label>

                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    navigate("/settings/privacy");
                  }}
                  className="w-full p-3.5 rounded-2xl border border-border bg-secondary/50 hover:bg-secondary text-xs font-semibold flex items-center justify-between transition"
                >
                  <span className="flex items-center gap-2">
                    <Shield className="w-4 h-4 text-snap" />
                    <span>Open Full Privacy Center (Typing, Filters &amp; Account Deletion)</span>
                  </span>
                  <ExternalLink className="w-3.5 h-3.5 text-muted-foreground" />
                </button>
              </div>
            )}

            {/* ===== 9. CLOSE FRIENDS & BLOCKED ===== */}
            {(panel === "closeFriends" || panel === "blocked") && !loading && (
              <div>
                {panel === "closeFriends" && (
                  <div className="p-3">
                    <div className="flex items-center gap-2 bg-secondary rounded-xl px-3 py-2">
                      <Search className="w-4 h-4 text-muted-foreground" />
                      <input
                        value={query}
                        onChange={(e) => setQuery(e.target.value)}
                        placeholder="Search flickers"
                        className="bg-transparent text-sm flex-1 focus:outline-none"
                      />
                    </div>
                  </div>
                )}
                <ul className="divide-y divide-border">
                  {filteredPeople.map((p) => (
                    <li key={p.id} className="p-3.5 flex items-center gap-3 hover:bg-secondary/30 transition">
                      <Avatar url={p.avatar_url} name={p.display_name} size={40} />
                      <div className="flex-1 min-w-0">
                        <div className="text-sm font-semibold truncate">{p.display_name}</div>
                        <div className="text-xs text-muted-foreground truncate">@{p.handle}</div>
                      </div>
                      {panel === "blocked" ? (
                        <button
                          onClick={() => unblockPerson(p.id)}
                          className="text-xs px-3 py-1.5 rounded-full border border-border hover:bg-secondary"
                        >
                          <Slash className="w-3.5 h-3.5 inline mr-1" /> Unblock
                        </button>
                      ) : (
                        <button
                          onClick={() => void toggleCloseFriend(p.id)}
                          className={`text-xs px-3.5 py-1.5 rounded-full border font-medium transition ${
                            closeFriendIds.includes(p.id)
                              ? "bg-snap text-snap-foreground border-transparent"
                              : "border-border hover:bg-secondary"
                          }`}
                        >
                          <Star className="w-3.5 h-3.5 inline mr-1" />
                          {closeFriendIds.includes(p.id) ? "Added" : "Add"}
                        </button>
                      )}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {/* ===== 9B. MUTED CHATS & ACCOUNTS ===== */}
            {panel === "muted" && !loading && (
              <div className="p-4 space-y-5">
                <p className="text-xs text-muted-foreground">
                  Muted chats and accounts stay silent — no banners, sounds, or ringing.
                </p>

                <div className="space-y-2">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
                    Muted Conversations ({mutedChats.length})
                  </h3>
                  {mutedChats.length === 0 ? (
                    <div className="rounded-2xl border border-border bg-card/40 p-5 text-center text-xs text-muted-foreground">
                      No muted conversations right now.
                    </div>
                  ) : (
                    <ul className="rounded-2xl border border-border bg-card/40 divide-y divide-border">
                      {mutedChats.map((p) => (
                        <li key={p.id} className="p-3.5 flex items-center gap-3">
                          <Avatar url={p.avatar_url} name={p.display_name} size={40} />
                          <div className="flex-1 min-w-0">
                            <div className="text-sm font-semibold truncate">{p.display_name}</div>
                            <div className="text-xs text-muted-foreground truncate">@{p.handle}</div>
                          </div>
                          <button
                            onClick={() => void unmuteChat(p.id)}
                            className="text-xs px-3 py-1.5 rounded-full border border-border hover:bg-secondary flex items-center gap-1.5"
                          >
                            <VolumeX className="w-3.5 h-3.5" /> Unmute
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>

                <div className="space-y-2">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
                    Muted Accounts ({mutedAccounts.length})
                  </h3>
                  {mutedAccounts.length === 0 ? (
                    <div className="rounded-2xl border border-border bg-card/40 p-5 text-center text-xs text-muted-foreground">
                      No muted accounts right now.
                    </div>
                  ) : (
                    <ul className="rounded-2xl border border-border bg-card/40 divide-y divide-border">
                      {mutedAccounts.map((p) => (
                        <li key={p.id} className="p-3.5 flex items-center gap-3">
                          <Avatar url={p.avatar_url} name={p.display_name} size={40} />
                          <div className="flex-1 min-w-0">
                            <div className="text-sm font-semibold truncate">{p.display_name}</div>
                            <div className="text-xs text-muted-foreground truncate">@{p.handle}</div>
                          </div>
                          <button
                            onClick={() => void unmuteAccount(p.id)}
                            className="text-xs px-3 py-1.5 rounded-full border border-border hover:bg-secondary flex items-center gap-1.5"
                          >
                            <VolumeX className="w-3.5 h-3.5" /> Unmute
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>
            )}

            {/* ===== 10. MEDIA & STORAGE ===== */}
            {panel === "mediaStorage" && <MediaStoragePanel />}

            {/* ===== 11. IN-APP UPDATES & HOT RELOAD ===== */}
            {panel === "updates" && <AppUpdatesPanel />}

            {/* ===== 12. ACCOUNT TOOLS ===== */}
            {panel === "tools" && (
              <div className="p-4 space-y-4">
                <div className="rounded-2xl border border-border bg-card/60 p-4 flex items-center gap-3.5">
                  <Avatar url={profile?.avatar_url} name={profile?.display_name} size={48} />
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-bold truncate">{profile?.display_name || "User"}</div>
                    <div className="text-xs text-muted-foreground truncate">@{profile?.handle || "user"}</div>
                    <div className="text-[11px] text-muted-foreground font-mono truncate mt-0.5">
                      {user?.email || user?.id}
                    </div>
                  </div>
                </div>

                <div className="rounded-2xl border border-border bg-card/40 divide-y divide-border">
                  <button
                    type="button"
                    onClick={() => {
                      void copyAppLink(getProfileShareUrl(profile?.handle || "me"), "Profile link copied!");
                    }}
                    className="w-full p-4 flex items-center justify-between text-left hover:bg-secondary/40 transition"
                  >
                    <div className="flex items-center gap-3">
                      <Copy className="w-4 h-4 text-snap" />
                      <div>
                        <div className="text-sm font-semibold">Copy Profile Link</div>
                        <div className="text-xs text-muted-foreground">Share @{profile?.handle || "user"} anywhere</div>
                      </div>
                    </div>
                    <ExternalLink className="w-4 h-4 text-muted-foreground" />
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      void shareOrCopyAppLink({
                        title: "Flick",
                        text: "Join me on Flick",
                        url: getAppHomeUrl(),
                        copiedMessage: "Flick app link copied!",
                      });
                    }}
                    className="w-full p-4 flex items-center justify-between text-left hover:bg-secondary/40 transition"
                  >
                    <div className="flex items-center gap-3">
                      <Share2 className="w-4 h-4 text-snap" />
                      <div>
                        <div className="text-sm font-semibold">Share Flick App</div>
                        <div className="text-xs text-muted-foreground">Invite friends with Flick&apos;s own link</div>
                      </div>
                    </div>
                    <ExternalLink className="w-4 h-4 text-muted-foreground" />
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      navigate("/settings/privacy");
                    }}
                    className="w-full p-4 flex items-center justify-between text-left hover:bg-secondary/40 transition"
                  >
                    <div className="flex items-center gap-3">
                      <Shield className="w-4 h-4 text-snap" />
                      <div>
                        <div className="text-sm font-semibold">Privacy Center</div>
                        <div className="text-xs text-muted-foreground">Typing indicators, keyword filters & account deletion</div>
                      </div>
                    </div>
                    <ExternalLink className="w-4 h-4 text-muted-foreground" />
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      navigate("/creator-insights");
                    }}
                    className="w-full p-4 flex items-center justify-between text-left hover:bg-secondary/40 transition"
                  >
                    <div className="flex items-center gap-3">
                      <BarChart3 className="w-4 h-4 text-snap" />
                      <div>
                        <div className="text-sm font-semibold">Creator Insights</div>
                        <div className="text-xs text-muted-foreground">Views, reach & engagement trends</div>
                      </div>
                    </div>
                    <ExternalLink className="w-4 h-4 text-muted-foreground" />
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      navigate("/verification");
                    }}
                    className="w-full p-4 flex items-center justify-between text-left hover:bg-secondary/40 transition"
                  >
                    <div className="flex items-center gap-3">
                      <BadgeCheck className="w-4 h-4 text-snap" />
                      <div>
                        <div className="text-sm font-semibold">Flick Verified</div>
                        <div className="text-xs text-muted-foreground">Check verification status or apply</div>
                      </div>
                    </div>
                    <ExternalLink className="w-4 h-4 text-muted-foreground" />
                  </button>
                </div>

                <PWAInstallButton variant="row" />

                <div className="rounded-2xl border border-border bg-card/40 p-4 flex items-center justify-between gap-3">
                  <div>
                    <div className="text-sm font-semibold">Export Account Data</div>
                    <div className="text-xs text-muted-foreground">Download a copy of your account data</div>
                  </div>
                  {exportLink ? (
                    <a
                      href={exportLink.url}
                      download={exportLink.filename}
                      className="px-3.5 py-2 rounded-full bg-snap text-snap-foreground text-xs font-bold flex items-center gap-1.5 shrink-0"
                    >
                      <FileCheck className="w-3.5 h-3.5" /> Download
                    </a>
                  ) : (
                    <button
                      type="button"
                      disabled={exportingData}
                      onClick={() => void handleExportAccountData()}
                      className="px-3.5 py-2 rounded-full bg-secondary hover:bg-secondary/80 border border-border text-xs font-bold flex items-center gap-1.5 shrink-0"
                    >
                      {exportingData ? (
                        <>
                          <Loader2 className="w-3.5 h-3.5 animate-spin" /> Preparing…
                        </>
                      ) : (
                        <>
                          <Download className="w-3.5 h-3.5" /> Export
                        </>
                      )}
                    </button>
                  )}
                </div>

                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    void signOut();
                  }}
                  className="w-full py-3 rounded-2xl border border-destructive/40 bg-destructive/10 hover:bg-destructive/20 text-destructive font-bold text-xs flex items-center justify-center gap-2 transition"
                >
                  <LogOut className="w-4 h-4" /> Sign Out of Flick
                </button>
              </div>
            )}
          </div>
        </motion.div>
      </motion.div>
    </AnimatePresence>,
    document.body
  );
}
