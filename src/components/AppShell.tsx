import { Link, Outlet, useLocation, useNavigate } from "react-router-dom";
import {
  Home,
  MessageCircle,
  User,
  LogOut,
  Plus,
  Bell,
  WifiOff,
  Building2,
  Compass,
  Search,
  Settings,
  Palette,
  Camera,
  LayoutGrid,
  Newspaper,
  Headphones,
  Clapperboard,
} from "lucide-react";
import { CommandPalette } from "./CommandPalette";
import { FlickPostModal } from "./post/FlickPostModal";
import type { QuotedPostData } from "./post/QuotedPostPreview";
import { videoPlaybackManager } from "@/lib/videoPlaybackManager";
import { CreateActionSheet } from "./CreateActionSheet";
import { useAuth } from "@/lib/auth";
import { Avatar } from "./Avatar";
import { AnimatePresence, motion } from "framer-motion";
import { CoachMark } from "./CoachMark";
import { ScrollHint } from "./ScrollHint";
import { NotificationsInbox } from "./NotificationsInbox";
import { InstitutionalNewsDrawer } from "./notifications/InstitutionalNewsDrawer";
import { GlobalAudioOverlay } from "./GlobalAudioOverlay";
import { initOfflineEngine } from "@/lib/offlineManager";
import { useHomeCameraSwipe } from "@/hooks/useHomeCameraSwipe";
import { triggerLightHaptic } from "@/lib/haptics";
import { Suspense, lazy, useEffect, useRef, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { initWebPush, linkWebPushUser, unlinkWebPushUser } from "@/lib/webPush";
import { initOneSignal, loginPushUser, logoutPushUser } from "@/lib/native/onesignal";
import { setupNativeAndroidPush } from "@/lib/native/nativePush";
import { startNewsNotificationChannel } from "@/lib/news";
import { bindNotificationRouter } from "@/lib/native/appLifecycle";
import { payloadToPath, navigateOnce, type NotifPayload } from "@/lib/native/deepLink";
import { setGlobalBadge } from "@/lib/notifications/badge";
import { useLenis } from "@/lib/useLenis";
import { initRealtimePushEngine, requestDesktopNotificationPermission } from "@/lib/realtimeNotifications";
import {
  clearAppPrefsCloudUser,
  isNotificationCategoryEnabled,
  syncAppPrefsFromCloud,
} from "@/lib/appPrefs";
import { RightRail } from "./layout/RightRail";
import { StudioSidebarProfile } from "./layout/StudioSidebarProfile";
import { PeepingFlickerMascot } from "./mascot/PeepingFlickerMascot";
import { setNotchActiveUserId } from "@/lib/notchNotification";
import { setNotifyActiveUserId } from "@/lib/notify";
import { PWAInstallButton } from "./pwa/PWAInstallButton";
import { clearThemeModeCloudUser, syncThemeModeFromCloud, useUiTheme } from "@/lib/themeMode";
import { syncDevicePrefsFromCloud } from "@/lib/devicePrefsSync";
import { initBackgroundManager } from "@/lib/background/backgroundManager";
import { startUpdateListener } from "@/lib/appUpdater";
import { GraffitiLogo, GraffitiWallBackdrop, ScrapbookLogo } from "@/components/theme/ThemeChrome";
import { ProfileSettings } from "./ProfileSettings";
import { NearbyPulseManager } from "./location/NearbyPulseManager";
import { isNativePlatform } from "@/lib/native/platform";
import { initPresenceTracking, recordUserActivity, useOnlinePresence } from "@/lib/presence";
import { InlineChatMusicBar } from "./music/InlineChatMusicBar";

export const formatNavBadge = (count: number): string | null => {
  if (!count || count <= 0) return null;
  return count > 9 ? "9+" : String(count);
};

const mobileTabs: { to: string; icon: typeof Home; label: string; center?: boolean; action?: boolean }[] = [
  { to: "/", icon: Home, label: "Home" },
  { to: "/explore", icon: Compass, label: "Explore" },
  { to: "#create", icon: Plus, label: "Create", center: true, action: true },
  { to: "/messages", icon: MessageCircle, label: "DMs" },
  { to: "/profile", icon: User, label: "Profile" },
];

export function AppShell() {
  const { pathname } = useLocation();
  const viewportRef = useRef<HTMLDivElement | null>(null);
  useLenis(viewportRef);
  const navigate = useNavigate();
  const { profile, signOut, user, sessionExpired } = useAuth();
  const [inboxOpen, setInboxOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [studioQuery, setStudioQuery] = useState("");
  const [newsDrawerOpen, setNewsDrawerOpen] = useState(false);
  const [unread, setUnread] = useState(0);
  const [unreadNews, setUnreadNews] = useState(0);
  const [unreadDMs, setUnreadDMs] = useState(0);
  const [postModalOpen, setPostModalOpen] = useState(false);
  const [postModalMode, setPostModalMode] = useState<"flick" | "institution">("flick");
  const [createSheetOpen, setCreateSheetOpen] = useState(false);
  const [quotedPost, setQuotedPost] = useState<QuotedPostData | null>(null);
  const [isOnline, setIsOnline] = useState(typeof navigator !== "undefined" ? navigator.onLine : true);
  const { connectionState } = useOnlinePresence();
  const { uiTheme, isStudio, isScrapbook, isGraffiti, setUiTheme } = useUiTheme();

  useHomeCameraSwipe();

  useEffect(() => {
    videoPlaybackManager.pauseAll();
    if (user?.id) {
      recordUserActivity(user.id);
    }
  }, [pathname, user?.id]);

  useEffect(() => {
    if (!user?.id) return;
    return initPresenceTracking(user.id);
  }, [user?.id]);

  useEffect(() => {
    return initOfflineEngine(setIsOnline);
  }, []);

  // Gentle OTA update listener ("middleman") against https://itzflick.vercel.app/version.json
  useEffect(() => {
    return startUpdateListener();
  }, []);

  // Keep local banner synchronized with verified backend/socket connectivity
  useEffect(() => {
    setIsOnline(connectionState !== "offline");
  }, [connectionState]);

  useEffect(() => {
    const handleOpenPost = (e: Event) => {
      const custom = e as CustomEvent<{ mode?: "flick" | "institution"; quotedPost?: QuotedPostData | null }>;
      setPostModalMode(custom?.detail?.mode === "institution" ? "institution" : "flick");
      setQuotedPost(custom?.detail?.quotedPost ?? null);
      setPostModalOpen(true);
    };
    const handleOpenNewsDrawer = () => setNewsDrawerOpen(true);
    window.addEventListener("flick:open-post-modal", handleOpenPost);
    window.addEventListener("flick:open-composer", handleOpenPost);
    window.addEventListener("flick:open-news-drawer", handleOpenNewsDrawer);
    return () => {
      window.removeEventListener("flick:open-post-modal", handleOpenPost);
      window.removeEventListener("flick:open-composer", handleOpenPost);
      window.removeEventListener("flick:open-news-drawer", handleOpenNewsDrawer);
    };
  }, []);

  // hide top bar & dock when inside chat routes, StoryComposer, or Camera
  const inThread = /^\/messages\/[^/]+/.test(pathname);
  const isChatRoute = pathname.startsWith("/messages");
  const isStoryComposer = pathname.startsWith("/stories/new");
  const isCameraRoute = pathname === "/camera";
  const chrome = !inThread && !isChatRoute && !isStoryComposer && !isCameraRoute;
  // Pages that manage their own viewport height (no extra main padding/max-width)
  const fullBleed = inThread || isChatRoute || isStoryComposer || isCameraRoute;
  const showDesktopSidebar = !isStoryComposer && !isCameraRoute;
  const isAnonymousRoute = pathname.startsWith("/anonymous");
  const isCreatorRoute = pathname.startsWith("/creator");
  // Wide desktops get a secondary contextual column on feed-style routes in Classic theme.
  const showRail =
    !isStudio &&
    !fullBleed &&
    !isAnonymousRoute &&
    !isCreatorRoute &&
    ["/", "/explore", "/discover", "/news", "/challenges", "/wallpapers", "/fashion", "/games", "/bookmarks"].includes(pathname);

  // Top-level tab order for swipe navigation
  const tabOrder = ["/", "/explore", "/messages", "/profile"];
  const currentIdx = tabOrder.findIndex((t) =>
    t === "/" ? pathname === "/" : pathname.startsWith(t),
  );

  useEffect(() => {
    if (!user) return;
    setNotifyActiveUserId(user.id);
    void syncAppPrefsFromCloud(user.id);
    void syncThemeModeFromCloud(user.id);
    void syncDevicePrefsFromCloud(user.id);
    const nativeApk = isNativePlatform();
    const cleanupBackground = initBackgroundManager(user.id);

    // Proactive standard browser push notification permission prompt (web only)
    let webPromptTimer: number | undefined;
    if (!nativeApk && typeof Notification !== "undefined" && Notification.permission === "default") {
      const askKey = `flick:push-prompted:${user.id}`;
      if (!localStorage.getItem(askKey)) {
        webPromptTimer = window.setTimeout(async () => {
          localStorage.setItem(askKey, "1");
          await requestDesktopNotificationPermission();
        }, 3500);
      }
    }

    // Initialize full realtime notification engine (DMs, notch, chimes, OS background pushes)
    const cleanupRealtimePush = initRealtimePushEngine({
      userId: user.id,
      navigate,
      getCurrentPath: () => window.location.pathname,
    });

    // Native & OneSignal push binding — never run web SW/OneSignal Web inside the Android APK
    let nativePushTimer: number | undefined;
    if (nativeApk) {
      nativePushTimer = window.setTimeout(() => {
        void initOneSignal().then(() => loginPushUser(user.id));
        void setupNativeAndroidPush(user.id);
      }, 1200);
    } else {
      void initWebPush().then(async (ready) => {
        if (ready) await linkWebPushUser(user.id);
      });
    }

    // 4-minute Flick News notification channel
    const stopNews = startNewsNotificationChannel();
    // Best-effort last_active touch for backend targeting/inactivity logic.
    void supabase
      .from("profiles")
      .update({})
      .eq("id", user.id)
      .then(() => {
        /* noop */
      });

    // 1. Load unread notifications with local read cache filter & user category preferences
    const loadNotifs = async () => {
      let readCache = new Set<string>();
      try {
        readCache = new Set(JSON.parse(localStorage.getItem(`flick:read_notifs_${user.id}`) ?? "[]"));
      } catch {}
      const { data } = await supabase
        .from("notifications")
        .select("id, kind, data")
        .eq("user_id", user.id)
        .is("read_at", null);
      const remainingUnread = (data ?? []).filter((n: { id: string; kind?: string; data?: unknown }) => {
        const meta = n.data as Record<string, unknown> | null | undefined;
        if (n.kind === "news" || Boolean(meta?.news_category)) return false;
        return !readCache.has(n.id) && isNotificationCategoryEnabled(n.kind || "");
      }).length;
      setUnread(remainingUnread);
      setGlobalBadge(remainingUnread);
    };

    // 2. Load unread DMs
    const loadDMs = async () => {
      const now = new Date().toISOString();
      const { data } = await supabase
        .from("messages")
        .select("id")
        .eq("recipient_id", user.id)
        .is("read_at", null)
        .or(`expires_at.is.null,expires_at.gt.${now}`);
      const count = data?.length ?? 0;
      setUnreadDMs(count);
      if (typeof window !== "undefined" && (window as unknown as { electronAPI?: { setBadgeCount?: (n: number) => void } }).electronAPI?.setBadgeCount) {
        (window as unknown as { electronAPI?: { setBadgeCount?: (n: number) => void } }).electronAPI?.setBadgeCount?.(count);
      }
    };

    loadNotifs();
    loadDMs();

    window.addEventListener("flick:notifications-updated", loadNotifs);
    window.addEventListener("flick:app-prefs-changed", loadNotifs);
    const onDmUnreadEvent = (e: Event) => {
      const custom = e as CustomEvent<{ total?: number; increment?: number }>;
      if (typeof custom.detail?.total === "number") {
        setUnreadDMs(custom.detail.total);
        if (typeof window !== "undefined" && (window as unknown as { electronAPI?: { setBadgeCount?: (n: number) => void } }).electronAPI?.setBadgeCount) {
          (window as unknown as { electronAPI?: { setBadgeCount?: (n: number) => void } }).electronAPI?.setBadgeCount?.(custom.detail.total);
        }
      } else if (typeof custom.detail?.increment === "number") {
        setUnreadDMs((prev) => {
          const next = Math.max(0, prev + custom.detail.increment!);
          if (typeof window !== "undefined" && (window as unknown as { electronAPI?: { setBadgeCount?: (n: number) => void } }).electronAPI?.setBadgeCount) {
            (window as unknown as { electronAPI?: { setBadgeCount?: (n: number) => void } }).electronAPI?.setBadgeCount?.(next);
          }
          return next;
        });
        void loadDMs();
      } else {
        void loadDMs();
      }
    };
    window.addEventListener("flick:dm-unread-updated", onDmUnreadEvent);
    window.addEventListener("flick:dm-sync-request", loadDMs);
    window.addEventListener("focus", loadDMs);
    window.addEventListener("flick:system-resume", loadDMs);

    const dmInterval = setInterval(() => {
      if (typeof document !== "undefined" && document.hidden) return;
      void loadDMs();
    }, 15000);

    const notifCh = supabase
      .channel(`inbox-count-${user.id}`)
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "notifications", filter: `user_id=eq.${user.id}` },
        loadNotifs,
      )
      .subscribe();

    const dmCh = supabase
      .channel(`dm-count-${user.id}`)
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "messages" },
        (payload) => {
          const row = (payload.new || payload.old) as { recipient_id?: string; sender_id?: string } | undefined;
          if (row?.recipient_id === user.id || row?.sender_id === user.id) {
            void loadDMs();
          }
        },
      )
      .subscribe();

    return () => {
      if (webPromptTimer) window.clearTimeout(webPromptTimer);
      if (nativePushTimer) window.clearTimeout(nativePushTimer);
      stopNews();
      cleanupRealtimePush();
      cleanupBackground();
      clearInterval(dmInterval);
      window.removeEventListener("flick:notifications-updated", loadNotifs);
      window.removeEventListener("flick:app-prefs-changed", loadNotifs);
      window.removeEventListener("flick:dm-unread-updated", onDmUnreadEvent);
      window.removeEventListener("flick:dm-sync-request", loadDMs);
      window.removeEventListener("focus", loadDMs);
      window.removeEventListener("flick:system-resume", loadDMs);
      supabase.removeChannel(notifCh);
      supabase.removeChannel(dmCh);
    };
  }, [user?.id]);

  // Detach OneSignal (web + native) external id when the user signs out.
  useEffect(() => {
    if (user) return;
    setNotchActiveUserId(null);
    setNotifyActiveUserId(null);
    clearAppPrefsCloudUser();
    clearThemeModeCloudUser();
    setGlobalBadge(0);
    void unlinkWebPushUser();
    void logoutPushUser();
  }, [user]);

  // Route notification taps — native (Capacitor) OR web (OneSignal Web SDK / SW postMessage).
  useEffect(() => {
    const unbindNative = bindNotificationRouter(navigate);
    const onWebPushNav = (e: Event) => {
      const detail = (e as CustomEvent).detail as { url?: string; data?: Record<string, unknown> };
      // Prefer the structured payload (type + resourceId) so taps land on the
      // exact DM thread / post / story; fall back to the raw launch URL.
      const mapped = payloadToPath(detail?.data as NotifPayload | undefined);
      if (mapped) {
        navigateOnce(navigate, mapped);
        return;
      }
      const url = detail?.url;
      if (url) {
        try {
          const u = new URL(url, location.origin);
          if (u.origin === location.origin) navigateOnce(navigate, u.pathname + u.search + u.hash);
          else window.open(u.toString(), "_blank");
        } catch {
          /* noop */
        }
      }
    };
    window.addEventListener("flick:push-navigate", onWebPushNav);
    return () => {
      unbindNative();
      window.removeEventListener("flick:push-navigate", onWebPushNav);
    };
  }, [navigate]);

  return (
    <div className="app-shell h-full overflow-hidden flex relative bg-background">
      {/* Persistent desktop sidebar — wide desktops ≥1280px; hidden on fullscreen Story Studio & Camera */}
      {showDesktopSidebar && (
        <aside
          className={`hidden xl:flex w-[272px] shrink-0 flex-col border-r border-border p-6 h-full overflow-y-auto z-30 ${
            isStudio
              ? "studio-sidebar-surface"
              : isGraffiti
                ? "graffiti-sidebar-surface"
                : "bg-background"
          }`}
        >
        <div className="flex items-center justify-between gap-2 mb-3">
          <Link
            to="/"
            className="flex items-center gap-2.5 text-left whitespace-nowrap shrink-0"
          >
            {isStudio ? (
              <>
                <span className="w-8 h-8 rounded-xl btn-studio-gradient grid place-items-center shrink-0">
                  <Camera className="w-4 h-4 text-white" />
                </span>
                <span className="font-display text-3xl leading-none tracking-tight text-foreground">
                  flick<span className="text-snap">.</span>
                </span>
              </>
            ) : isGraffiti ? (
              <GraffitiLogo />
            ) : isScrapbook ? (
              <ScrapbookLogo />
            ) : (
              <span className="font-display text-3xl tracking-tight">
                flick<span className="text-snap">.</span>
              </span>
            )}
          </Link>
          <button
            type="button"
            onClick={() => setNewsDrawerOpen(true)}
            title="Official Bulletins Drawer"
            aria-label="Open Official Bulletins Drawer"
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-secondary/70 hover:bg-secondary border border-border text-xs font-semibold text-foreground transition focus-visible:ring-2 focus-visible:ring-snap focus:outline-none cursor-pointer"
          >
            <Building2 className="w-3.5 h-3.5 text-snap shrink-0" />
            <span>Bulletins</span>
            {formatNavBadge(unreadNews) && (
              <span className="font-mono text-[10px] font-bold text-snap tabular-nums">
                {formatNavBadge(unreadNews)}
              </span>
            )}
          </button>
        </div>

        {/* Studio Theme: Centered Flick Profile Card in Left Sidebar */}
        {isStudio && <StudioSidebarProfile />}
        <nav className="flex flex-col gap-1 mt-1" aria-label="Main sidebar">
          {/* 1. Home */}
          <Link
            to="/"
            title="Home"
            aria-label="Home"
            className={`flex items-center justify-start gap-3.5 px-3.5 py-2.5 rounded-xl text-[15px] transition focus-visible:ring-2 focus-visible:ring-snap focus:outline-none whitespace-nowrap ${
              pathname === "/"
                ? isGraffiti
                  ? "graffiti-nav-active font-bold"
                  : isStudio
                    ? "text-foreground font-semibold bg-accent"
                    : "bg-secondary font-semibold"
                : "text-muted-foreground hover:text-foreground hover:bg-secondary/60"
            }`}
          >
            <Home className={`w-5 h-5 shrink-0 ${pathname === "/" && isStudio ? "text-snap" : ""}`} />
            <span>Home</span>
          </Link>

          {/* 2. Explore */}
          <Link
            to="/explore"
            title="Explore"
            aria-label="Explore"
            data-coach="coach-explore"
            className={`flex items-center justify-center xl:justify-start gap-3.5 px-3 xl:px-3.5 py-2.5 rounded-xl text-[15px] transition focus-visible:ring-2 focus-visible:ring-snap focus:outline-none whitespace-nowrap ${
              pathname.startsWith("/explore")
                ? isGraffiti
                  ? "graffiti-nav-active font-bold"
                  : isStudio
                    ? "text-foreground font-semibold bg-accent"
                    : "bg-secondary font-semibold"
                : "text-muted-foreground hover:text-foreground hover:bg-secondary/60"
            }`}
          >
            <Compass className={`w-5 h-5 shrink-0 ${pathname.startsWith("/explore") && isStudio ? "text-snap" : ""}`} />
            <span className="hidden xl:inline">Explore</span>
          </Link>

          {/* 2b. Flick Discover (replaces standalone News Wire, includes News Wire tab) */}
          <Link
            to="/discover"
            title="Discover"
            aria-label="Discover"
            className={`flex items-center justify-center xl:justify-start gap-3.5 px-3 xl:px-3.5 py-2.5 rounded-xl text-[15px] transition relative focus-visible:ring-2 focus-visible:ring-snap focus:outline-none whitespace-nowrap ${
              pathname.startsWith("/discover") || pathname.startsWith("/news")
                ? isGraffiti
                  ? "graffiti-nav-active font-bold"
                  : isStudio
                    ? "text-foreground font-semibold bg-accent"
                    : "bg-secondary font-semibold"
                : "text-muted-foreground hover:text-foreground hover:bg-secondary/60"
            }`}
          >
            <Clapperboard
              className={`w-5 h-5 shrink-0 ${
                pathname.startsWith("/discover") || pathname.startsWith("/news") ? "text-snap" : ""
              }`}
            />
            <span className="hidden xl:inline">Discover</span>
            {formatNavBadge(unreadNews) && (
              <span className="hidden xl:inline ml-auto bg-snap text-snap-foreground text-[10px] font-bold rounded-full px-1.5 py-0.5 shadow-sm tabular-nums">
                {formatNavBadge(unreadNews)}
              </span>
            )}
          </Link>

          {/* 2c. Flick Music */}
          <Link
            to="/music"
            title="Flick Music"
            aria-label="Flick Music"
            className={`flex items-center justify-center xl:justify-start gap-3.5 px-3 xl:px-3.5 py-2.5 rounded-xl text-[15px] transition focus-visible:ring-2 focus-visible:ring-snap focus:outline-none whitespace-nowrap ${
              pathname.startsWith("/music")
                ? "bg-secondary font-semibold"
                : "text-muted-foreground hover:text-foreground hover:bg-secondary/60"
            }`}
          >
            <Headphones className={`w-5 h-5 shrink-0 ${pathname.startsWith("/music") ? "text-snap" : ""}`} />
            <span className="hidden xl:inline">Music</span>
          </Link>

          {/* Classic Create button (in Studio, Create CTA lives in top bar like the reference) */}
          {!isStudio && (
            <button
              type="button"
              data-coach="coach-create"
              onClick={() => {
                void triggerLightHaptic();
                setCreateSheetOpen(true);
              }}
              aria-label="Create: New post, Camera, or Go live"
              title="Create"
              className={`flex items-center justify-center xl:justify-start gap-3.5 px-3 xl:px-3.5 py-2.5 text-[15px] transition font-bold my-1 group focus-visible:ring-2 focus-visible:ring-snap focus:outline-none cursor-pointer ${
                isGraffiti
                  ? "graffiti-tag-btn rounded-xl -rotate-1"
                  : isScrapbook
                    ? "rounded-xl bg-[#1d4ed8] text-white border-2 border-[#1f1b16] shadow-[3px_3px_0_rgba(31,27,22,0.22)] hover:opacity-95"
                    : "rounded-full bg-snap text-snap-foreground hover:opacity-95 shadow-md shadow-snap/20"
              }`}
            >
              <Plus className="w-5 h-5 shrink-0 group-hover:rotate-90 transition-transform duration-200" />
              <span className="hidden xl:inline">{isGraffiti ? "DROP FLICK" : "Create"}</span>
            </button>
          )}

          {/* 3. DMs */}
          <Link
            to="/messages"
            title="Direct Messages"
            aria-label="Direct Messages"
            data-coach="coach-dm"
            className={`flex items-center justify-center xl:justify-start gap-3.5 px-3 xl:px-3.5 py-2.5 rounded-xl text-[15px] transition relative focus-visible:ring-2 focus-visible:ring-snap focus:outline-none whitespace-nowrap ${
              pathname.startsWith("/messages")
                ? isGraffiti
                  ? "graffiti-nav-active font-bold"
                  : isStudio
                    ? "text-foreground font-semibold bg-accent"
                    : "bg-secondary font-semibold"
                : "text-muted-foreground hover:text-foreground hover:bg-secondary/60"
            }`}
          >
            <MessageCircle className={`w-5 h-5 shrink-0 ${pathname.startsWith("/messages") && isStudio ? "text-snap" : ""}`} />
            <span>DMs</span>
            {formatNavBadge(unreadDMs) && (
              <span className="ml-auto bg-snap text-snap-foreground text-[10px] font-bold rounded-full px-1.5 py-0.5 shadow-sm tabular-nums">
                {formatNavBadge(unreadDMs)}
              </span>
            )}
          </Link>

          {/* 4. Profile */}
          <Link
            to="/profile"
            title="Profile"
            aria-label="Profile"
            data-coach="coach-profile"
            className={`flex items-center justify-center xl:justify-start gap-3.5 px-3 xl:px-3.5 py-2.5 rounded-xl text-[15px] transition focus-visible:ring-2 focus-visible:ring-snap focus:outline-none whitespace-nowrap ${
              pathname.startsWith("/profile")
                ? isGraffiti
                  ? "graffiti-nav-active font-bold"
                  : isStudio
                    ? "text-foreground font-semibold bg-accent"
                    : "bg-secondary font-semibold"
                : "text-muted-foreground hover:text-foreground hover:bg-secondary/60"
            }`}
          >
            <User className={`w-5 h-5 shrink-0 ${pathname.startsWith("/profile") && isStudio ? "text-snap" : ""}`} />
            <span className="hidden xl:inline">Profile</span>
          </Link>

          {/* 5. Notifications */}
          <button
            type="button"
            onClick={() => setInboxOpen(true)}
            title="Notifications"
            aria-label="Notifications"
            className="flex items-center justify-start gap-3.5 px-3.5 py-2.5 rounded-xl text-[15px] transition hover:bg-secondary/60 text-muted-foreground hover:text-foreground text-left relative focus-visible:ring-2 focus-visible:ring-snap focus:outline-none cursor-pointer"
          >
            <Bell className="w-5 h-5 shrink-0" />
            <span>Notifications</span>
            {formatNavBadge(unread) && (
              <span className="ml-auto bg-snap text-snap-foreground text-[10px] font-bold rounded-full px-1.5 py-0.5 shadow-sm tabular-nums">
                {formatNavBadge(unread)}
              </span>
            )}
          </button>

          {/* 6. Flick Hub (Spaces, FYOP, Games, Anonymous, Calls, About Creator) */}
          <Link
            to="/hub"
            title="Flick Hub"
            aria-label="Flick Hub"
            className={`flex items-center justify-center xl:justify-start gap-3.5 px-3 xl:px-3.5 py-2.5 rounded-xl text-[15px] transition focus-visible:ring-2 focus-visible:ring-snap focus:outline-none whitespace-nowrap ${
              pathname.startsWith("/hub") ||
              pathname.startsWith("/games") ||
              pathname.startsWith("/anonymous") ||
              pathname.startsWith("/space") ||
              pathname.startsWith("/challenges")
                ? isStudio
                  ? "text-foreground font-semibold bg-accent"
                  : "bg-secondary font-semibold"
                : "text-muted-foreground hover:text-foreground hover:bg-secondary/60"
            }`}
          >
            <LayoutGrid className={`w-5 h-5 shrink-0 ${pathname.startsWith("/hub") && isStudio ? "text-snap" : ""}`} />
            <span className="hidden xl:inline">Hub</span>
          </Link>

          {/* 8. Settings */}
          <button
            type="button"
            onClick={() => setSettingsOpen(true)}
            title="Settings & Themes"
            aria-label="Settings"
            className="flex items-center justify-center xl:justify-start gap-3.5 px-3 xl:px-3.5 py-2.5 rounded-xl text-[15px] transition text-muted-foreground hover:text-foreground hover:bg-secondary/60 text-left focus-visible:ring-2 focus-visible:ring-snap focus:outline-none cursor-pointer whitespace-nowrap"
          >
            <Settings className="w-5 h-5 shrink-0" />
            <span className="hidden xl:inline">Settings</span>
          </button>
        </nav>
        <div className="mt-auto pt-4 space-y-2">
          {/* Quick 1-Tap Theme Switcher */}
          <button
            type="button"
            onClick={() => {
              const next =
                uiTheme === "classic"
                  ? "studio"
                  : uiTheme === "studio"
                    ? "scrapbook"
                    : uiTheme === "scrapbook"
                      ? "graffiti"
                      : "classic";
              setUiTheme(next, { autoMode: true });
            }}
            title="Cycle theme (Classic, Studio, Scrapbook, Graffiti)"
            className="w-full flex items-center justify-center xl:justify-between gap-2 px-3 py-2 rounded-xl bg-secondary/60 hover:bg-secondary text-xs font-medium text-muted-foreground hover:text-foreground transition cursor-pointer"
          >
            <span className="flex items-center gap-2 min-w-0">
              <Palette className="w-3.5 h-3.5 text-snap shrink-0" />
              <span className="hidden xl:inline truncate">
                {uiTheme === "scrapbook"
                  ? "Scrapbook"
                  : uiTheme === "graffiti"
                    ? "Graffiti"
                    : isStudio
                      ? "Studio theme"
                      : "Classic theme"}
              </span>
            </span>
            <span className="hidden xl:inline text-[10px] font-semibold text-snap shrink-0">
              Switch
            </span>
          </button>

          <button
            type="button"
            onClick={() => window.dispatchEvent(new CustomEvent("flick:open-command-palette"))}
            title="Quick Jump & Actions (Ctrl+K)"
            aria-label="Quick Jump and Actions"
            className="w-full flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-secondary/50 hover:bg-secondary border border-border/80 text-xs text-muted-foreground hover:text-foreground transition focus-visible:ring-2 focus-visible:ring-snap focus:outline-none cursor-pointer"
          >
            <span className="flex items-center gap-2">
              <Search className="w-3.5 h-3.5 text-snap shrink-0" />
              <span className="font-medium">Quick jump</span>
            </span>
            <kbd className="px-1.5 py-0.5 rounded bg-background border border-border text-[10px] font-mono text-muted-foreground">
              Ctrl+K
            </kbd>
          </button>

          <PWAInstallButton variant="sidebar" />

          {isStudio ? (
            <button
              type="button"
              onClick={signOut}
              className="w-full flex items-center justify-center xl:justify-start gap-3 px-3 py-2.5 rounded-xl text-sm text-muted-foreground hover:text-foreground hover:bg-secondary/60 transition cursor-pointer"
            >
              <LogOut className="w-4 h-4 shrink-0" />
              <span className="hidden xl:inline">Sign out</span>
            </button>
          ) : (
            <div className="flex items-center justify-center xl:justify-start gap-3 p-2 xl:p-3 rounded-2xl xl:border border-border">
              <Avatar url={profile?.avatar_url} name={profile?.display_name} size={40} />
              <div className="hidden xl:block flex-1 min-w-0">
                <div className="font-semibold truncate text-sm">{profile?.display_name}</div>
                <div className="text-xs text-muted-foreground truncate">@{profile?.handle}</div>
              </div>
              <button
                onClick={signOut}
                className="hidden xl:block text-muted-foreground hover:text-foreground"
                aria-label="Sign out"
              >
                <LogOut className="w-4 h-4" />
              </button>
            </div>
          )}
        </div>
        </aside>
      )}

      {/* Right column: fixed non-scrolling top bar(s) above the sole scrollable main viewport */}
      <div className="relative flex-1 min-w-0 min-h-0 h-full flex flex-col overflow-hidden bg-background">
        {/* Offline Audio & Visual Alert Banner */}
        {!isOnline && (
          <div className="shrink-0 z-40 bg-amber-500/20 backdrop-blur-xl border-b border-amber-500/40 text-amber-200 text-xs py-2 px-4 flex items-center justify-center gap-2 font-semibold shadow-md">
            <WifiOff className="w-4 h-4 text-amber-400 shrink-0" />
            <span>You&rsquo;re offline &mdash; showing cached flicks</span>
          </div>
        )}
        {sessionExpired && (
          <div className="shrink-0 z-40 bg-destructive/20 backdrop-blur-xl border-b border-destructive/40 text-foreground text-xs py-2.5 px-4 flex items-center justify-center gap-3 font-semibold shadow-md">
            <span>Your session expired &mdash; sign in again to load your feed, stories &amp; DMs.</span>
            <button
              type="button"
              onClick={() => void signOut()}
              className="px-3 py-1 rounded-full bg-snap text-snap-foreground text-xs font-bold cursor-pointer hover:opacity-90 transition"
            >
              Sign in again
            </button>
          </div>
        )}

        {/* Studio Desktop Top Toolbar — sits ABOVE <main> so child sticky headers never collide */}
        {isStudio && chrome && (
          <header className="hidden xl:flex shrink-0 z-30 items-center justify-between gap-6 px-8 xl:px-10 py-3.5 bg-background/95 backdrop-blur-md border-b border-border/70">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (pathname !== "/") {
                  navigate(`/explore${studioQuery.trim() ? `?q=${encodeURIComponent(studioQuery.trim())}` : ""}`);
                } else {
                  window.dispatchEvent(new CustomEvent("flick:studio-search", { detail: studioQuery }));
                }
              }}
              className="relative flex-1 max-w-md"
            >
              <Search className="w-4 h-4 text-muted-foreground absolute left-4 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={studioQuery}
                onChange={(e) => {
                  const val = e.target.value;
                  setStudioQuery(val);
                  if (pathname === "/") {
                    window.dispatchEvent(new CustomEvent("flick:studio-search", { detail: val }));
                  }
                }}
                placeholder="Search flickers, flicks, or tags…"
                className="w-full h-10 rounded-full bg-card border border-border pl-11 pr-4 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-snap/30 shadow-xs"
              />
            </form>

            <div className="flex items-center gap-3 shrink-0">
              <button
                type="button"
                onClick={() => setInboxOpen(true)}
                aria-label="Notifications"
                title="Notifications"
                className="relative w-10 h-10 rounded-full bg-card border border-border hover:bg-secondary grid place-items-center text-foreground transition cursor-pointer"
              >
                <Bell className="w-[18px] h-[18px]" />
                {formatNavBadge(unread) && (
                  <span className="absolute -top-0.5 -right-0.5 min-w-[18px] h-[18px] px-1 rounded-full bg-snap text-snap-foreground text-[10px] font-bold grid place-items-center tabular-nums">
                    {formatNavBadge(unread)}
                  </span>
                )}
              </button>

              <Link
                to="/messages"
                aria-label="Direct Messages"
                title="Direct Messages"
                className="relative w-10 h-10 rounded-full bg-card border border-border hover:bg-secondary grid place-items-center text-foreground transition"
              >
                <MessageCircle className="w-[18px] h-[18px]" />
                {formatNavBadge(unreadDMs) && (
                  <span className="absolute -top-0.5 -right-0.5 min-w-[18px] h-[18px] px-1 rounded-full bg-snap text-snap-foreground text-[10px] font-bold grid place-items-center tabular-nums">
                    {formatNavBadge(unreadDMs)}
                  </span>
                )}
              </Link>

              <button
                type="button"
                data-coach="coach-create"
                onClick={() => {
                  void triggerLightHaptic();
                  setCreateSheetOpen(true);
                }}
                className="h-10 px-5 rounded-full btn-studio-gradient font-semibold text-sm flex items-center gap-2 transition active:scale-[0.98] whitespace-nowrap cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>New flick</span>
              </button>
            </div>
          </header>
        )}

        {/* Mobile/tablet top bar — sits ABOVE <main> so child sticky headers never collide */}
        {chrome && (
          <div className="xl:hidden shrink-0 z-30 flex items-center justify-between px-4 sm:px-6 pb-3 safe-area-top bg-background/95 backdrop-blur-md border-b border-border">
            <div className="flex items-center gap-2.5">
              <Link to="/" className="flex items-center gap-2.5 whitespace-nowrap">
                {isStudio ? (
                  <>
                    <span className="w-9 h-9 rounded-xl btn-studio-gradient grid place-items-center shrink-0">
                      <Camera className="w-5 h-5 text-white" />
                    </span>
                    <span className="font-display text-[26px] leading-none tracking-tight text-foreground">
                      flick<span className="text-snap">.</span>
                    </span>
                  </>
                ) : isGraffiti ? (
                  <GraffitiLogo compact />
                ) : isScrapbook ? (
                  <ScrapbookLogo compact />
                ) : (
                  <span className="font-display text-[26px] leading-none tracking-tight">
                    flick<span className="text-snap">.</span>
                  </span>
                )}
              </Link>
            </div>
            <div className="flex items-center gap-2.5">
              <PWAInstallButton variant="icon" />
              <Link
                to="/music"
                className={`relative w-10 h-10 rounded-full grid place-items-center transition focus-visible:ring-2 focus-visible:ring-snap focus:outline-none ${
                  pathname.startsWith("/music") ? "bg-snap/20 text-snap" : "bg-secondary text-foreground"
                }`}
                aria-label="Flick Music"
                title="Flick Music"
              >
                <Headphones className="w-5 h-5" />
              </Link>
              <Link
                to="/hub"
                className={`relative w-10 h-10 rounded-full grid place-items-center transition focus-visible:ring-2 focus-visible:ring-snap focus:outline-none ${
                  pathname.startsWith("/hub") ? "bg-snap/20 text-snap" : "bg-secondary text-foreground"
                }`}
                aria-label="Flick Hub"
                title="Flick Hub"
              >
                <LayoutGrid className="w-5 h-5" />
              </Link>
              <Link
                to="/discover"
                className={`relative w-10 h-10 rounded-full grid place-items-center transition focus-visible:ring-2 focus-visible:ring-snap focus:outline-none ${
                  pathname.startsWith("/discover") || pathname.startsWith("/news")
                    ? "bg-snap text-snap-foreground"
                    : "bg-secondary text-foreground"
                }`}
                aria-label="Flick Discover"
                title="Flick Discover"
              >
                <Clapperboard
                  className={`w-5 h-5 ${
                    pathname.startsWith("/discover") || pathname.startsWith("/news")
                      ? "text-snap-foreground"
                      : "text-snap"
                  }`}
                />
                {formatNavBadge(unreadNews) && (
                  <span className="absolute -top-1 -right-1 min-w-[20px] h-[20px] px-1 rounded-full bg-snap text-snap-foreground text-[11px] font-bold grid place-items-center tabular-nums">
                    {formatNavBadge(unreadNews)}
                  </span>
                )}
              </Link>
              <button
                onClick={() => setInboxOpen(true)}
                className="relative w-10 h-10 rounded-full bg-secondary grid place-items-center focus-visible:ring-2 focus-visible:ring-snap focus:outline-none"
                aria-label="Notifications"
              >
                <Bell className="w-5 h-5" />
                {formatNavBadge(unread) && (
                  <span className="absolute -top-1 -right-1 min-w-[20px] h-[20px] px-1 rounded-full bg-snap text-snap-foreground text-[11px] font-bold grid place-items-center tabular-nums">
                    {formatNavBadge(unread)}
                  </span>
                )}
              </button>
            </div>
          </div>
        )}

        {/* Inline Flick Music Now Playing Strip across Flick screens (non-overlaying) */}
        {chrome && <InlineChatMusicBar />}

        {/* Main viewport — the only vertical scroll container */}
        <main
          ref={viewportRef}
          data-app-viewport
          className={`flex-1 min-w-0 min-h-0 relative overflow-x-hidden no-scrollbar bg-background ${
            fullBleed ? "overflow-y-hidden h-full flex flex-col" : "overflow-y-auto"
          }`}
          onTouchStart={(e) => {
            if (!chrome || currentIdx < 0 || e.touches.length !== 1) return;
            const target = e.currentTarget as HTMLElement & {
              _swipeStartX?: number;
              _swipeStartY?: number;
              _swipeStartAt?: number;
            };
            target._swipeStartX = e.touches[0].clientX;
            target._swipeStartY = e.touches[0].clientY;
            target._swipeStartAt = performance.now();
          }}
          onTouchEnd={(e) => {
            if (!chrome || currentIdx < 0 || e.changedTouches.length !== 1) return;
            const target = e.currentTarget as HTMLElement & {
              _swipeStartX?: number;
              _swipeStartY?: number;
              _swipeStartAt?: number;
            };
            if (target._swipeStartX == null || target._swipeStartY == null) return;
            const dx = e.changedTouches[0].clientX - target._swipeStartX;
            const dy = e.changedTouches[0].clientY - target._swipeStartY;
            const dt = Math.max(1, performance.now() - (target._swipeStartAt || 0));
            const vx = (dx / dt) * 1000;
            target._swipeStartX = undefined;
            target._swipeStartY = undefined;
            if (Math.abs(dx) < Math.abs(dy) * 1.4) return;
            if ((dx > 85 || vx > 420) && currentIdx > 0) {
              void triggerLightHaptic();
              navigate(tabOrder[currentIdx - 1]);
            } else if ((dx < -85 || vx < -420) && currentIdx < tabOrder.length - 1) {
              void triggerLightHaptic();
              navigate(tabOrder[currentIdx + 1]);
            }
          }}
        >
          {isGraffiti && !fullBleed && <GraffitiWallBackdrop />}
          <AnimatePresence mode="wait">
            <motion.div
              key={pathname}
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
              className={`w-full min-w-0 overflow-x-hidden ${
                fullBleed
                  ? "h-full flex flex-col flex-1 min-h-0"
                  : `mx-auto max-w-[640px] md:max-w-[760px] lg:max-w-[840px] xl:max-w-none md:px-6 xl:px-10 ${chrome ? "pb-[calc(6.5rem+env(safe-area-inset-bottom,0px))] xl:pb-10" : ""}`
              }`}
            >
              <Outlet />
            </motion.div>
          </AnimatePresence>
        </main>
        {/* Mobile & tablet floating 5-item bottom dock: pinned directly inside right column so it never clips off-screen */}
        {chrome && (
          <nav
            className="xl:hidden absolute bottom-0 inset-x-0 px-2.5 pt-2 z-50 pointer-events-none mobile-dock-wrap"
            aria-label="Mobile and tablet navigation bar"
          >
            <div
              className="pointer-events-auto mx-auto max-w-md md:max-w-lg mobile-dock-surface rounded-[28px] px-2 md:px-4 py-2 grid grid-cols-5 items-center"
            >
            {mobileTabs.map((t) => {
              const active =
                pathname === t.to ||
                (!t.action && t.to !== "/" && pathname.startsWith(t.to));
              if (t.center || t.action) {
                return (
                  <button
                    key={t.label}
                    type="button"
                    onClick={() => {
                      void triggerLightHaptic();
                      setCreateSheetOpen(true);
                    }}
                    aria-label="Create: New post, Camera, or Go live"
                    className="flex flex-col items-center -mt-7 relative group focus-visible:ring-2 focus-visible:ring-snap focus:outline-none"
                    title="Create"
                  >
                    <motion.div
                      whileTap={{ scale: 0.9 }}
                      className={`w-[58px] h-[58px] grid place-items-center cursor-pointer ${
                        isStudio
                          ? "rounded-full btn-studio-gradient"
                          : isGraffiti
                            ? "rounded-2xl -rotate-3 border-2 border-[#070709] shadow-[3px_3px_0_#ff3e9d]"
                            : isScrapbook
                              ? "rounded-2xl rotate-2 bg-[#1d4ed8] border-2 border-[#1f1b16] shadow-[3px_3px_0_rgba(31,27,22,0.28)]"
                              : "rounded-full shadow-[0_0_30px_rgba(180,255,80,0.5)]"
                      }`}
                      style={
                        isStudio || isScrapbook
                          ? undefined
                          : isGraffiti
                            ? {
                                background:
                                  "linear-gradient(135deg, #ff6a1a 0%, #ff3e9d 45%, #84f526 100%)",
                              }
                            : {
                                background:
                                  "radial-gradient(circle at 30% 30%, oklch(0.95 0.18 130), oklch(0.7 0.22 150))",
                              }
                      }
                    >
                      <Plus
                        className={`w-7 h-7 stroke-[2.8] ${
                          isStudio || isScrapbook
                            ? "text-white"
                            : isGraffiti
                              ? "text-[#070709]"
                              : "text-snap-foreground"
                        }`}
                      />
                    </motion.div>
                    <span className="text-[11px] font-bold mt-1 text-foreground/90 tracking-tight">
                      {t.label}
                    </span>
                  </button>
                );
              }
              return (
                <Link
                  key={t.to}
                  to={t.to}
                  aria-label={t.label}
                  data-coach={
                    t.to === "/messages"
                      ? "coach-dm"
                      : t.to === "/profile"
                        ? "coach-profile"
                        : undefined
                  }
                  className={`relative flex flex-col items-center gap-1 py-2 transition focus-visible:ring-2 focus-visible:ring-snap focus:outline-none ${
                    active ? "text-foreground" : "text-muted-foreground/80"
                  }`}
                >
                  <motion.div whileTap={{ scale: 0.85 }} className="relative">
                    <t.icon
                      className={`w-6 h-6 ${
                        active
                          ? isStudio
                            ? "text-snap stroke-[2.4]"
                            : "drop-shadow-[0_0_8px_rgba(180,255,80,0.7)] stroke-[2.4]"
                          : ""
                      }`}
                    />
                    {t.to === "/messages" && formatNavBadge(unreadDMs) && (
                      <span className="absolute -top-1.5 -right-2.5 min-w-[18px] h-[18px] px-1 rounded-full bg-snap text-snap-foreground text-[10px] font-extrabold grid place-items-center shadow-sm">
                        {formatNavBadge(unreadDMs)}
                      </span>
                    )}
                  </motion.div>
                  <span className={`text-[11px] tracking-tight ${active ? "font-bold" : "font-medium"}`}>
                    {t.label}
                  </span>
                  {active && (
                    <motion.span
                      layoutId="navdot"
                      className="absolute -bottom-0.5 w-7 h-1 rounded-full bg-snap"
                      transition={{ type: "spring", stiffness: 380, damping: 30 }}
                    />
                  )}
                </Link>
              );
            })}
            </div>
          </nav>
        )}
      </div>

      {/* Optional right rail — only when there is genuine horizontal room */}
      {showRail && <RightRail />}

      <CoachMark />
      {!fullBleed && <ScrollHint />}
      <NotificationsInbox open={inboxOpen} onClose={() => setInboxOpen(false)} />
      <InstitutionalNewsDrawer
        open={newsDrawerOpen}
        onOpen={() => setNewsDrawerOpen(true)}
        onClose={() => setNewsDrawerOpen(false)}
        onUnreadCountChange={setUnreadNews}
      />
      <FlickPostModal
        open={postModalOpen}
        defaultMode={postModalMode}
        quotedPost={quotedPost}
        onClose={() => {
          setPostModalOpen(false);
          setQuotedPost(null);
        }}
      />
      <CreateActionSheet
        open={createSheetOpen}
        onClose={() => setCreateSheetOpen(false)}
        onOpenPost={() => {
          setPostModalMode("flick");
          setQuotedPost(null);
          setPostModalOpen(true);
        }}
      />
      <CommandPalette onOpenNotifications={() => setInboxOpen(true)} />
      <GlobalAudioOverlay />
      <PeepingFlickerMascot />
      <NearbyPulseManager />
      <ProfileSettings open={settingsOpen} onClose={() => setSettingsOpen(false)} />
    </div>
  );
}
