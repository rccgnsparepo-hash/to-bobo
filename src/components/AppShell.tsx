import { Link, Outlet, useLocation, useNavigate } from "react-router-dom";
import {
  Home,
  MessageCircle,
  User,
  LogOut,
  ImageIcon,
  Gamepad2,
  Newspaper,
  Plus,
  Bell,
  Camera,
  MoreHorizontal,
  Trophy,
  BarChart3,
  X,
  Type,
  WifiOff,
  Building2,
  ChevronDown,
  Layers,
  Sparkles,
  Radio,
  Globe,
  Compass,
  Search,
  VenetianMask,
} from "lucide-react";
import { CommandPalette } from "./CommandPalette";
import { FlickPostModal } from "./post/FlickPostModal";
import { CreateActionSheet } from "./CreateActionSheet";
import { useAuth } from "@/lib/auth";
import { useTenant } from "@/lib/tenantContext";
import { WorkspaceSwitcherModal } from "./workspace/WorkspaceSwitcherModal";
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
import { isNotificationCategoryEnabled } from "@/lib/appPrefs";
import { RightRail } from "./layout/RightRail";
import { PeepingFlickerMascot } from "./mascot/PeepingFlickerMascot";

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
  const { profile, signOut, user } = useAuth();
  const { currentTenant } = useTenant();
  const [workspaceModalOpen, setWorkspaceModalOpen] = useState(false);
  const [inboxOpen, setInboxOpen] = useState(false);
  const [newsDrawerOpen, setNewsDrawerOpen] = useState(false);
  const [unread, setUnread] = useState(0);
  const [unreadNews, setUnreadNews] = useState(0);
  const [unreadDMs, setUnreadDMs] = useState(0);
  const [moreOpen, setMoreOpen] = useState(false);
  const [postModalOpen, setPostModalOpen] = useState(false);
  const [postModalMode, setPostModalMode] = useState<"flick" | "institution">("flick");
  const [createSheetOpen, setCreateSheetOpen] = useState(false);
  const [isOnline, setIsOnline] = useState(typeof navigator !== "undefined" ? navigator.onLine : true);

  useHomeCameraSwipe();

  useEffect(() => {
    return initOfflineEngine(setIsOnline);
  }, []);

  useEffect(() => {
    const handleOpenPost = (e: Event) => {
      const custom = e as CustomEvent<{ mode?: "flick" | "institution" }>;
      setPostModalMode(custom?.detail?.mode === "institution" ? "institution" : "flick");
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

  // hide top bar when inside chat thread or chat list, and hide dock when in open chat thread
  const inThread = /^\/messages\/[^/]+/.test(pathname);
  const isChatRoute = pathname.startsWith("/messages");
  const chrome = !inThread && !isChatRoute;
  // Pages that manage their own viewport height (no extra main padding/max-width)
  const fullBleed = inThread || isChatRoute;
  const isAnonymousRoute = pathname.startsWith("/anonymous");
  // Wide desktops get a secondary contextual column on feed-style routes.
  const showRail = !fullBleed && !isAnonymousRoute && ["/", "/explore", "/news", "/challenges", "/wallpapers", "/fashion", "/games", "/bookmarks"].includes(pathname);

  // Top-level tab order for swipe navigation
  const tabOrder = ["/", "/explore", "/messages", "/profile"];
  const currentIdx = tabOrder.findIndex((t) =>
    t === "/" ? pathname === "/" : pathname.startsWith(t),
  );

  useEffect(() => {
    if (!user) return;
    // Proactive standard browser push notification permission prompt
    if (typeof Notification !== "undefined" && Notification.permission === "default") {
      const askKey = `flick:push-prompted:${user.id}`;
      if (!localStorage.getItem(askKey)) {
        window.setTimeout(async () => {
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

    // Native & OneSignal push binding
    void initWebPush().then(async (ready) => {
      if (ready) await linkWebPushUser(user.id);
    });
    void initOneSignal().then(() => loginPushUser(user.id));
    void setupNativeAndroidPush(user.id);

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
      stopNews();
      cleanupRealtimePush();
      clearInterval(dmInterval);
      window.removeEventListener("flick:notifications-updated", loadNotifs);
      window.removeEventListener("flick:app-prefs-changed", loadNotifs);
      window.removeEventListener("flick:dm-unread-updated", onDmUnreadEvent);
      window.removeEventListener("focus", loadDMs);
      window.removeEventListener("flick:system-resume", loadDMs);
      supabase.removeChannel(notifCh);
      supabase.removeChannel(dmCh);
    };
  }, [user?.id]);

  // Detach OneSignal (web + native) external id when the user signs out.
  useEffect(() => {
    if (user) return;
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
    <div className="app-shell h-[100dvh] overflow-hidden flex relative bg-background">
      {/* Persistent desktop sidebar — compact ≥1024px, full ≥1280px. Never scrolls with content. */}
      <aside className="hidden lg:flex w-[88px] xl:w-[260px] shrink-0 flex-col border-r border-border p-3 xl:p-6 h-full overflow-y-auto bg-background z-30">
        <div className="flex items-center justify-between gap-2 mb-4">
          <Link
            to="/"
            className="font-display text-2xl xl:text-3xl tracking-tight text-center xl:text-left"
          >
            f<span className="hidden xl:inline">lick</span>
            <span className="text-snap">.</span>
          </Link>
          <button
            type="button"
            onClick={() => setNewsDrawerOpen(true)}
            title="Institutional News Wire"
            aria-label="Open Institutional News Drawer"
            className="hidden xl:inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-secondary/70 hover:bg-secondary border border-border text-xs font-semibold text-foreground transition focus-visible:ring-2 focus-visible:ring-snap focus:outline-none"
          >
            <Building2 className="w-3.5 h-3.5 text-snap shrink-0" />
            <span>Wire</span>
            {formatNavBadge(unreadNews) && (
              <span className="font-mono text-[10px] font-bold text-snap tabular-nums">
                {formatNavBadge(unreadNews)}
              </span>
            )}
          </button>
        </div>

        {/* Multitenant Workspace Selector Pill */}
        <button
          type="button"
          onClick={() => setWorkspaceModalOpen(true)}
          className="mb-6 w-full flex items-center justify-between gap-2 p-2 rounded-2xl bg-secondary/80 hover:bg-secondary border border-border transition text-left group"
          title="Switch Workspace / Tenant"
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <div
              className="w-7 h-7 rounded-xl flex items-center justify-center font-bold text-xs shrink-0 border shadow-inner"
              style={{
                borderColor: `${currentTenant.accent_color}50`,
                backgroundColor: `${currentTenant.accent_color}25`,
                color: currentTenant.accent_color,
              }}
            >
              {currentTenant.name.charAt(0)}
            </div>
            <div className="hidden xl:block min-w-0 flex-1">
              <div className="text-xs font-bold text-foreground truncate leading-tight">
                {currentTenant.name}
              </div>
              <div className="text-[10px] text-muted-foreground truncate font-mono">
                #{currentTenant.slug}
              </div>
            </div>
          </div>
          <ChevronDown className="hidden xl:block w-3.5 h-3.5 text-muted-foreground group-hover:text-foreground transition shrink-0" />
        </button>
        <nav className="flex flex-col gap-1.5" aria-label="Main sidebar">
          {/* 1. Home */}
          <Link
            to="/"
            title="Home"
            aria-label="Home"
            className={`flex items-center justify-center xl:justify-start gap-4 px-3 xl:px-4 py-3 rounded-full text-lg transition focus-visible:ring-2 focus-visible:ring-snap focus:outline-none ${
              pathname === "/" ? "bg-secondary font-semibold" : "hover:bg-secondary/60"
            }`}
          >
            <Home className="w-6 h-6 shrink-0" />
            <span className="hidden xl:inline">Home</span>
          </Link>

          {/* 2. Explore */}
          <Link
            to="/explore"
            title="Explore"
            aria-label="Explore"
            className={`flex items-center justify-center xl:justify-start gap-4 px-3 xl:px-4 py-3 rounded-full text-lg transition focus-visible:ring-2 focus-visible:ring-snap focus:outline-none ${
              pathname.startsWith("/explore") ? "bg-secondary font-semibold" : "hover:bg-secondary/60"
            }`}
          >
            <Compass className="w-6 h-6 shrink-0" />
            <span className="hidden xl:inline">Explore</span>
          </Link>

          {/* Single Lime "+" button as Create entry */}
          <button
            type="button"
            onClick={() => {
              void triggerLightHaptic();
              setCreateSheetOpen(true);
            }}
            aria-label="Create: New post, Camera, or Go live"
            title="Create"
            className="flex items-center justify-center xl:justify-start gap-4 px-3 xl:px-4 py-3 rounded-full text-lg transition bg-snap text-snap-foreground hover:opacity-95 font-bold shadow-md shadow-snap/20 my-1 group focus-visible:ring-2 focus-visible:ring-snap focus:outline-none cursor-pointer"
          >
            <Plus className="w-6 h-6 shrink-0 text-snap-foreground group-hover:rotate-90 transition-transform duration-200" />
            <span className="hidden xl:inline">Create</span>
          </button>

          {/* 3. DMs */}
          <Link
            to="/messages"
            title="Direct Messages"
            aria-label="Direct Messages"
            className={`flex items-center justify-center xl:justify-start gap-4 px-3 xl:px-4 py-3 rounded-full text-lg transition relative focus-visible:ring-2 focus-visible:ring-snap focus:outline-none ${
              pathname.startsWith("/messages") ? "bg-secondary font-semibold" : "hover:bg-secondary/60"
            }`}
          >
            <MessageCircle className="w-6 h-6 shrink-0" />
            <span className="hidden xl:inline">DMs</span>
            {formatNavBadge(unreadDMs) && (
              <span className="absolute top-1.5 right-2 xl:static xl:ml-auto bg-snap text-snap-foreground text-[10px] xl:text-xs font-bold rounded-full px-1.5 xl:px-2 py-0.5 shadow-sm">
                {formatNavBadge(unreadDMs)}
              </span>
            )}
          </Link>

          {/* 4. Profile */}
          <Link
            to="/profile"
            title="Profile"
            aria-label="Profile"
            className={`flex items-center justify-center xl:justify-start gap-4 px-3 xl:px-4 py-3 rounded-full text-lg transition focus-visible:ring-2 focus-visible:ring-snap focus:outline-none ${
              pathname.startsWith("/profile") ? "bg-secondary font-semibold" : "hover:bg-secondary/60"
            }`}
          >
            <User className="w-6 h-6 shrink-0" />
            <span className="hidden xl:inline">Profile</span>
          </Link>

          {/* 5. Notifications */}
          <button
            type="button"
            onClick={() => setInboxOpen(true)}
            title="Notifications"
            aria-label="Notifications"
            className="flex items-center justify-center xl:justify-start gap-4 px-3 xl:px-4 py-3 rounded-full text-lg transition hover:bg-secondary/60 text-left relative focus-visible:ring-2 focus-visible:ring-snap focus:outline-none cursor-pointer"
          >
            <Bell className="w-6 h-6 shrink-0" />
            <span className="hidden xl:inline">Notifications</span>
            {formatNavBadge(unread) && (
              <span className="absolute top-1.5 right-2 xl:static xl:ml-auto bg-snap text-snap-foreground text-[10px] xl:text-xs font-bold rounded-full px-1.5 xl:px-2 py-0.5 shadow-sm">
                {formatNavBadge(unread)}
              </span>
            )}
          </button>

          {/* 6. Flick Games */}
          <Link
            to="/games"
            title="Flick Games"
            aria-label="Flick Games"
            className={`flex items-center justify-center xl:justify-start gap-4 px-3 xl:px-4 py-3 rounded-full text-lg transition focus-visible:ring-2 focus-visible:ring-snap focus:outline-none ${
              pathname.startsWith("/games") ? "bg-secondary font-semibold" : "hover:bg-secondary/60"
            }`}
          >
            <Gamepad2 className="w-6 h-6 shrink-0 text-amber-400" />
            <span className="hidden xl:inline">Flick Games</span>
          </Link>

          {/* 7. Anonymous Vault */}
          <Link
            to="/anonymous"
            title="Anonymous"
            aria-label="Anonymous"
            className={`flex items-center justify-center xl:justify-start gap-4 px-3 xl:px-4 py-3 rounded-full text-lg transition focus-visible:ring-2 focus-visible:ring-snap focus:outline-none ${
              pathname.startsWith("/anonymous")
                ? "bg-snap/15 text-snap font-semibold"
                : "hover:bg-snap/10 text-foreground/90"
            }`}
          >
            <VenetianMask className="w-6 h-6 shrink-0 text-snap" />
            <span className="hidden xl:inline">Anonymous</span>
          </Link>
        </nav>
        <div className="mt-auto space-y-2.5">
          <button
            type="button"
            onClick={() => window.dispatchEvent(new CustomEvent("flick:open-command-palette"))}
            title="Quick Jump & Actions (Ctrl+K)"
            aria-label="Quick Jump and Actions"
            className="w-full flex items-center justify-center xl:justify-between gap-2 px-3 py-2 rounded-xl bg-secondary/50 hover:bg-secondary border border-border/80 text-xs text-muted-foreground hover:text-foreground transition focus-visible:ring-2 focus-visible:ring-snap focus:outline-none"
          >
            <span className="flex items-center gap-2">
              <Search className="w-3.5 h-3.5 text-snap shrink-0" />
              <span className="hidden xl:inline font-medium">Quick jump</span>
            </span>
            <kbd className="hidden xl:inline px-1.5 py-0.5 rounded bg-background border border-border text-[10px] font-mono text-muted-foreground">
              Ctrl+K
            </kbd>
          </button>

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
        </div>
      </aside>

      {/* Main viewport — the only vertical scroll container */}
      <main
        ref={viewportRef}
        data-app-viewport
        className={`flex-1 min-w-0 min-h-0 relative z-10 overflow-x-hidden no-scrollbar ${
          isAnonymousRoute ? "bg-[#090a08]" : "bg-background"
        } ${
          fullBleed ? "overflow-y-hidden h-full flex flex-col" : "overflow-y-auto"
        }`}
      >
        {/* Offline Audio & Visual Alert Banner */}
        {!isOnline && (
          <div className="sticky top-0 z-40 bg-amber-500/20 backdrop-blur-xl border-b border-amber-500/40 text-amber-200 text-xs py-2 px-4 flex items-center justify-center gap-2 font-bold shadow-md">
            <WifiOff className="w-4 h-4 text-amber-400 shrink-0 animate-pulse" />
            <span>U no get internet again ooo! Browsing cached Flicks & Stories</span>
          </div>
        )}

        {/* Mobile/tablet top bar — bell & font studio */}
        {chrome && (
          <div className="lg:hidden sticky top-0 z-30 flex items-center justify-between px-4 py-2.5 bg-background/85 backdrop-blur border-b border-border">
            <div className="flex items-center gap-2">
              <Link to="/" className="font-display text-xl tracking-tight">
                flick<span className="text-snap">.</span>
              </Link>
              <button
                type="button"
                onClick={() => setWorkspaceModalOpen(true)}
                className="flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-secondary/80 border border-border/80 text-xs font-semibold text-foreground/90 max-w-[140px]"
                title="Switch Workspace"
              >
                <span
                  className="w-2 h-2 rounded-full shrink-0"
                  style={{ backgroundColor: currentTenant.accent_color }}
                />
                <span className="truncate text-[11px] font-bold">{currentTenant.name}</span>
                <ChevronDown className="w-3 h-3 text-muted-foreground shrink-0" />
              </button>
            </div>
            <div className="flex items-center gap-2">
              <Link
                to="/anonymous"
                className={`relative w-9 h-9 rounded-full grid place-items-center transition focus-visible:ring-2 focus-visible:ring-snap focus:outline-none ${
                  isAnonymousRoute ? "bg-snap/20 text-snap" : "bg-secondary text-snap"
                }`}
                aria-label="Anonymous"
                title="Anonymous"
              >
                <VenetianMask className="w-4 h-4" />
              </Link>
              <button
                type="button"
                onClick={() => setNewsDrawerOpen(true)}
                className="relative w-9 h-9 rounded-full bg-secondary grid place-items-center focus-visible:ring-2 focus-visible:ring-snap focus:outline-none"
                aria-label="Institutional News Wire"
                title="Institutional News Wire"
              >
                <Building2 className="w-4 h-4 text-snap" />
                {formatNavBadge(unreadNews) && (
                  <span className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-snap text-snap-foreground text-[10px] font-bold grid place-items-center tabular-nums">
                    {formatNavBadge(unreadNews)}
                  </span>
                )}
              </button>
              <button
                onClick={() => setInboxOpen(true)}
                className="relative w-9 h-9 rounded-full bg-secondary grid place-items-center focus-visible:ring-2 focus-visible:ring-snap focus:outline-none"
                aria-label="Notifications"
              >
                <Bell className="w-4 h-4" />
                {formatNavBadge(unread) && (
                  <span className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-snap text-snap-foreground text-[10px] font-bold grid place-items-center tabular-nums">
                    {formatNavBadge(unread)}
                  </span>
                )}
              </button>
            </div>
          </div>
        )}
        <AnimatePresence mode="wait">
          <motion.div
            key={pathname}
            initial={{ opacity: 0, x: 24 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: -24 }}
            transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
            className={`w-full overflow-x-hidden ${
              fullBleed
                ? "h-full flex flex-col flex-1 min-h-0"
                : `mx-auto max-w-[640px] lg:max-w-none lg:px-8 xl:px-10 ${chrome ? "pb-28 lg:pb-10" : ""}`
            }`}
            drag={chrome && currentIdx >= 0 ? "x" : false}
            dragDirectionLock
            dragConstraints={{ left: 0, right: 0 }}
            dragElastic={0.22}
            onDragEnd={(_, info) => {
              const dx = info.offset.x,
                vx = info.velocity.x;
              if (currentIdx < 0) return;
              if ((dx > 80 || vx > 400) && currentIdx > 0) {
                void triggerLightHaptic();
                navigate(tabOrder[currentIdx - 1]);
              } else if ((dx < -80 || vx < -400) && currentIdx < tabOrder.length - 1) {
                void triggerLightHaptic();
                navigate(tabOrder[currentIdx + 1]);
              }
            }}
          >
            <Outlet />
          </motion.div>
        </AnimatePresence>
      </main>

      {/* Optional right rail — only when there is genuine horizontal room */}
      {showRail && <RightRail />}

      {/* Mobile/tablet floating 5-item bottom dock: Home, Explore, "+", DMs, Profile */}
      {chrome && (
        <nav className="lg:hidden fixed bottom-4 inset-x-3 z-40 pointer-events-none" aria-label="Mobile navigation bar">
          <motion.div
            initial={{ y: 100, opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            transition={{ delay: 0.1, duration: 0.5, ease: [0.22, 1, 0.36, 1] }}
            className="pointer-events-auto mx-auto max-w-md card-glass rounded-[28px] px-2 py-1.5 grid grid-cols-5 items-center shadow-[0_20px_50px_-15px_rgba(0,0,0,0.8)]"
            style={{
              background: "linear-gradient(160deg, rgba(20,22,28,0.92), rgba(8,9,12,0.88))",
            }}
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
                      className="w-14 h-14 rounded-full grid place-items-center shadow-[0_0_30px_rgba(180,255,80,0.5)] cursor-pointer"
                      style={{
                        background:
                          "radial-gradient(circle at 30% 30%, oklch(0.95 0.18 130), oklch(0.7 0.22 150))",
                      }}
                    >
                      <Plus className="w-6 h-6 text-snap-foreground" />
                    </motion.div>
                    <span className="text-[9px] uppercase tracking-wider mt-1 text-foreground/80 font-bold">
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
                  className={`relative flex flex-col items-center gap-1 py-2.5 transition focus-visible:ring-2 focus-visible:ring-snap focus:outline-none ${
                    active ? "text-foreground" : "text-muted-foreground/70"
                  }`}
                >
                  <motion.div whileTap={{ scale: 0.85 }} className="relative">
                    <t.icon
                      className={`w-5 h-5 ${active ? "drop-shadow-[0_0_8px_rgba(180,255,80,0.7)]" : ""}`}
                    />
                    {t.to === "/messages" && formatNavBadge(unreadDMs) && (
                      <span className="absolute -top-1 -right-2 min-w-[15px] h-[15px] px-1 rounded-full bg-snap text-snap-foreground text-[9px] font-bold grid place-items-center shadow-sm">
                        {formatNavBadge(unreadDMs)}
                      </span>
                    )}
                  </motion.div>
                  <span className="text-[9px] uppercase tracking-wider">{t.label}</span>
                  {active && (
                    <motion.span
                      layoutId="navdot"
                      className="absolute -bottom-0.5 w-6 h-1 rounded-full bg-snap"
                      transition={{ type: "spring", stiffness: 380, damping: 30 }}
                    />
                  )}
                </Link>
              );
            })}
          </motion.div>
        </nav>
      )}

      {/* More sheet — gives mobile access to Wallpapers, Flick Games, Camera & More */}
      <AnimatePresence>
        {moreOpen && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => setMoreOpen(false)}
            className="lg:hidden fixed inset-0 z-50 bg-black/70 backdrop-blur flex items-end"
          >
            <motion.div
              initial={{ y: 60 }}
              animate={{ y: 0 }}
              exit={{ y: 60 }}
              onClick={(e) => e.stopPropagation()}
              className="w-full bg-card border-t border-border rounded-t-3xl p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] space-y-2"
            >
              <div className="flex items-center justify-between mb-2">
                <h3 className="font-display text-xl">More</h3>
                <button onClick={() => setMoreOpen(false)}>
                  <X className="w-5 h-5" />
                </button>
              </div>
              <button
                type="button"
                onClick={() => {
                  setMoreOpen(false);
                  setPostModalMode("flick");
                  setPostModalOpen(true);
                }}
                className="w-full flex items-center gap-3 p-3 rounded-2xl bg-snap/10 border border-snap/30 text-left hover:bg-snap/20 transition group"
              >
                <span className="w-10 h-10 rounded-full bg-snap text-snap-foreground grid place-items-center group-hover:rotate-90 transition-transform">
                  <Plus className="w-5 h-5" />
                </span>
                <div>
                  <div className="font-bold text-foreground">What's flickering?</div>
                  <div className="text-xs text-muted-foreground">Post to the algorithm feed</div>
                </div>
              </button>
              {[
                { to: "/anonymous", icon: VenetianMask, label: "Anonymous Vault" },
                { to: "/world", icon: Globe, label: "Flick World" },
                { to: "/space", icon: Radio, label: "Go Live & Flick Space" },
                { to: "/games", icon: Gamepad2, label: "Flick Games (Level Devil)" },
                { to: "/creator-insights", icon: BarChart3, label: "Creator Insights" },
                { to: "/camera", icon: Camera, label: "Camera & Stories" },
                { to: "/challenges", icon: Trophy, label: "Challenges" },
              ].map((m) => (
                <Link
                  key={m.to}
                  to={m.to}
                  onClick={() => setMoreOpen(false)}
                  className="flex items-center gap-3 p-3 rounded-2xl hover:bg-secondary/60"
                >
                  <span className="w-10 h-10 rounded-full bg-secondary grid place-items-center">
                    <m.icon className="w-5 h-5" />
                  </span>
                  <span className="font-semibold">{m.label}</span>
                </Link>
              ))}
              <button
                onClick={() => {
                  setMoreOpen(false);
                  setWorkspaceModalOpen(true);
                }}
                className="w-full text-left flex items-center gap-3 p-3 rounded-2xl hover:bg-secondary/60"
              >
                <span className="w-10 h-10 rounded-full bg-secondary grid place-items-center relative">
                  <Building2 className="w-5 h-5 text-snap" />
                </span>
                <div>
                  <div className="font-semibold">Workspaces & Tenants</div>
                  <div className="text-xs text-muted-foreground">{currentTenant.name}</div>
                </div>
              </button>
              <button
                onClick={() => {
                  setMoreOpen(false);
                  setInboxOpen(true);
                }}
                className="w-full text-left flex items-center gap-3 p-3 rounded-2xl hover:bg-secondary/60"
              >
                <span className="w-10 h-10 rounded-full bg-secondary grid place-items-center relative">
                  <Bell className="w-5 h-5" />
                  {unread > 0 && (
                    <span className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-snap text-snap-foreground text-[10px] font-bold grid place-items-center">
                      {unread > 99 ? "99+" : unread}
                    </span>
                  )}
                </span>
                <span className="font-semibold">Notifications</span>
              </button>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      <CoachMark />
      {!fullBleed && <ScrollHint />}
      <NotificationsInbox open={inboxOpen} onClose={() => setInboxOpen(false)} />
      <InstitutionalNewsDrawer
        open={newsDrawerOpen}
        onOpen={() => setNewsDrawerOpen(true)}
        onClose={() => setNewsDrawerOpen(false)}
        onUnreadCountChange={setUnreadNews}
      />
      <WorkspaceSwitcherModal
        isOpen={workspaceModalOpen}
        onClose={() => setWorkspaceModalOpen(false)}
      />
      <FlickPostModal
        open={postModalOpen}
        defaultMode={postModalMode}
        onClose={() => setPostModalOpen(false)}
      />
      <CreateActionSheet
        open={createSheetOpen}
        onClose={() => setCreateSheetOpen(false)}
        onOpenPost={() => {
          setPostModalMode("flick");
          setPostModalOpen(true);
        }}
      />
      <CommandPalette onOpenNotifications={() => setInboxOpen(true)} />
      <GlobalAudioOverlay />
      <PeepingFlickerMascot />
    </div>
  );
}
