import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import {
  ArrowLeft,
  Bell,
  GraduationCap,
  Heart,
  MessageCircle,
  Moon,
  Music2,
  Phone,
  Radio,
  Sparkles,
  Volume2,
  Shield,
} from "lucide-react";
import { useAppPrefs } from "@/lib/appPrefs";
import { formatMessageNotification } from "@/lib/notifications/messagePreview";
import { soundEngine } from "@/lib/soundEngine";

interface NotifPrefsLocal {
  quietHours: boolean;
  quietFrom: number;
  quietTo: number;
}

function readQuietPrefs(): NotifPrefsLocal {
  try {
    const raw = localStorage.getItem("flick:notif-prefs");
    if (raw) {
      const p = JSON.parse(raw) as Partial<NotifPrefsLocal>;
      return {
        quietHours: Boolean(p.quietHours),
        quietFrom: typeof p.quietFrom === "number" ? p.quietFrom : 22,
        quietTo: typeof p.quietTo === "number" ? p.quietTo : 7,
      };
    }
  } catch {}
  return { quietHours: false, quietFrom: 22, quietTo: 7 };
}

function saveQuietPrefs(next: NotifPrefsLocal) {
  try {
    const raw = localStorage.getItem("flick:notif-prefs");
    const prev = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
    localStorage.setItem("flick:notif-prefs", JSON.stringify({ ...prev, ...next }));
  } catch {}
}

function ToggleRow({
  label,
  description,
  checked,
  onChange,
}: {
  label: string;
  description?: string;
  checked: boolean;
  onChange: (val: boolean) => void;
}) {
  return (
    <div className="flex items-center justify-between gap-4 py-2.5 border-b border-border/60 last:border-b-0">
      <div className="min-w-0">
        <div className="text-sm font-semibold text-foreground">{label}</div>
        {description && <div className="text-xs text-muted-foreground mt-0.5">{description}</div>}
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        onClick={() => onChange(!checked)}
        className={`relative w-11 h-6 rounded-full shrink-0 transition-colors ${
          checked ? "bg-snap" : "bg-secondary border border-border"
        }`}
      >
        <span
          className={`absolute top-0.5 left-0.5 w-5 h-5 rounded-full bg-white shadow transition-transform ${
            checked ? "translate-x-5" : "translate-x-0"
          }`}
        />
      </button>
    </div>
  );
}

export default function NotificationSettingsPage() {
  const { prefs, update } = useAppPrefs();
  const [quiet, setQuiet] = useState<NotifPrefsLocal>(readQuietPrefs);
  const [soundEnabled, setSoundEnabled] = useState<boolean>(() => soundEngine.isSoundEnabled());

  useEffect(() => {
    saveQuietPrefs(quiet);
  }, [quiet]);

  const preview = formatMessageNotification({
    senderName: "Tolu Adeyemi",
    senderAvatarUrl: null,
    content: "Meet us at the cafeteria after 4 PM!",
    mediaType: "text",
    privacy: {
      showContent: prefs.notifShowMessageContent,
      showSenderName: prefs.notifShowSenderName,
      showProfilePicture: prefs.notifShowProfilePicture,
      lockScreenPreviewsOnlyUnlocked: prefs.notifLockScreenPreviewsOnlyUnlocked,
    },
  });

  const openAndroidSystemSettings = () => {
    try {
      const bridge = (window as unknown as { FlickAndroid?: { openNotificationSettings?: () => void } }).FlickAndroid;
      if (bridge?.openNotificationSettings) {
        bridge.openNotificationSettings();
        return;
      }
    } catch {}
  };

  return (
    <div className="min-h-screen bg-background text-foreground pb-24">
      <div className="max-w-3xl mx-auto px-4 py-6 space-y-5">
        <header className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <Link
              to="/settings/privacy"
              className="w-9 h-9 rounded-full bg-secondary grid place-items-center hover:bg-secondary/80 transition"
              aria-label="Back"
            >
              <ArrowLeft className="w-4 h-4" />
            </Link>
            <div>
              <h1 className="font-display text-2xl font-bold flex items-center gap-2">
                <Bell className="w-5 h-5 text-snap" />
                <span>Notification Settings</span>
              </h1>
              <p className="text-xs text-muted-foreground">
                Control previews, privacy, sounds, quiet hours, and channels
              </p>
            </div>
          </div>
          <Link to="/whats-new" className="text-xs font-semibold text-snap hover:underline">
            What&apos;s New
          </Link>
        </header>

        {/* Live Privacy Preview */}
        <section className="p-4 rounded-3xl bg-card border border-border space-y-2.5">
          <div className="flex items-center justify-between text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
            <span className="flex items-center gap-1.5">
              <Shield className="w-3.5 h-3.5 text-snap" /> Live Lock-Screen Preview
            </span>
            <span>{preview.androidVisibility === 0 ? "Private" : "Standard"}</span>
          </div>
          <div className="rounded-2xl bg-secondary/80 border border-border p-3.5 flex items-center gap-3">
            <div className="w-10 h-10 rounded-full bg-snap/20 border border-snap/40 grid place-items-center font-bold text-xs text-foreground shrink-0">
              {preview.avatarUrl || prefs.notifShowProfilePicture ? "TA" : "f"}
            </div>
            <div className="min-w-0 flex-1">
              <div className="text-sm font-bold truncate">{preview.title}</div>
              <div className="text-xs text-muted-foreground truncate">{preview.body}</div>
            </div>
            <span className="text-[10px] font-mono text-muted-foreground">now</span>
          </div>
        </section>

        {/* Messages & Privacy */}
        <section className="p-5 rounded-3xl bg-card border border-border">
          <h2 className="text-sm font-bold flex items-center gap-2 mb-2">
            <MessageCircle className="w-4 h-4 text-sky-400" /> Messages &amp; Privacy
          </h2>
          <p className="text-[11px] text-muted-foreground mb-2">
            Live typing indicators stay strictly inside the open chat — &ldquo;was typing but didn&apos;t send&rdquo; push notifications are permanently disabled.
          </p>
          <ToggleRow label="Direct messages" checked={prefs.notificationsDMs} onChange={(v) => update({ notificationsDMs: v })} />
          <ToggleRow label="Group messages" checked={prefs.notificationsGroups} onChange={(v) => update({ notificationsGroups: v })} />
          <ToggleRow label="Show message content" description="Display the actual message text or media label" checked={prefs.notifShowMessageContent} onChange={(v) => update({ notifShowMessageContent: v })} />
          <ToggleRow label="Show sender name" description="Hide to display generic Flick alert titles" checked={prefs.notifShowSenderName} onChange={(v) => update({ notifShowSenderName: v })} />
          <ToggleRow label="Show sender profile picture" checked={prefs.notifShowProfilePicture} onChange={(v) => update({ notifShowProfilePicture: v })} />
          <ToggleRow label="Hide previews on lock screen" description="Keep full content visible only after unlocking" checked={prefs.notifLockScreenPreviewsOnlyUnlocked} onChange={(v) => update({ notifLockScreenPreviewsOnlyUnlocked: v })} />
          <ToggleRow label="Enable Quick Reply" description="Reply directly from Android notifications" checked={prefs.notifQuickReplyEnabled} onChange={(v) => update({ notifQuickReplyEnabled: v })} />
        </section>

        {/* Calls */}
        <section className="p-5 rounded-3xl bg-card border border-border">
          <h2 className="text-sm font-bold flex items-center gap-2 mb-2">
            <Phone className="w-4 h-4 text-emerald-400" /> Calls
          </h2>
          <ToggleRow label="Incoming calls" checked={prefs.notificationsCalls} onChange={(v) => update({ notificationsCalls: v })} />
          <ToggleRow label="Missed calls" checked={prefs.notificationsMissedCalls} onChange={(v) => update({ notificationsMissedCalls: v })} />
          <ToggleRow label="Call ringtone & sounds" checked={prefs.notificationsCallSounds} onChange={(v) => update({ notificationsCallSounds: v })} />
        </section>

        {/* Social */}
        <section className="p-5 rounded-3xl bg-card border border-border">
          <h2 className="text-sm font-bold flex items-center gap-2 mb-2">
            <Heart className="w-4 h-4 text-pink-400" /> Social Activity
          </h2>
          <ToggleRow label="All social notifications" checked={prefs.socialNotificationsEnabled} onChange={(v) => update({ socialNotificationsEnabled: v })} />
          <ToggleRow label="Likes & reactions" checked={prefs.notificationsLikes} onChange={(v) => update({ notificationsLikes: v })} />
          <ToggleRow label="Comments & replies" checked={prefs.notificationsComments} onChange={(v) => update({ notificationsComments: v })} />
          <ToggleRow label="New followers" checked={prefs.notificationsFlickers} onChange={(v) => update({ notificationsFlickers: v })} />
          <ToggleRow label="Stories & story replies" checked={prefs.notificationsStories} onChange={(v) => update({ notificationsStories: v })} />
          <ToggleRow label="Mentions & tags" checked={prefs.allowTags} onChange={(v) => update({ allowTags: v })} />
        </section>

        {/* News Wire & Discover */}
        <section className="p-5 rounded-3xl bg-card border border-border">
          <h2 className="text-sm font-bold flex items-center gap-2 mb-2">
            <Radio className="w-4 h-4 text-amber-400" /> Discover &amp; News Wire
          </h2>
          <ToggleRow label="Discover & news alerts" checked={prefs.newsPopups} onChange={(v) => update({ newsPopups: v })} />
          <ToggleRow label="Breaking news bulletins" checked={prefs.newsBreakingAlerts} onChange={(v) => update({ newsBreakingAlerts: v })} />
          <ToggleRow label="Followed creator new videos" description="Uses shared cached metadata — mute individual creators in Discover" checked={prefs.newsCreatorVideoAlerts} onChange={(v) => update({ newsCreatorVideoAlerts: v })} />
          <ToggleRow label="Trending video digests" checked={prefs.newsTrendingAlerts} onChange={(v) => update({ newsTrendingAlerts: v })} />
        </section>

        {/* Music */}
        <section className="p-5 rounded-3xl bg-card border border-border">
          <h2 className="text-sm font-bold flex items-center gap-2 mb-2">
            <Music2 className="w-4 h-4 text-emerald-400" /> Flick Music
          </h2>
          <ToggleRow label="Music notifications" checked={prefs.notificationsMusic} onChange={(v) => update({ notificationsMusic: v })} />
          <ToggleRow label="Followed artist drops" checked={prefs.notificationsArtistUpdates} onChange={(v) => update({ notificationsArtistUpdates: v })} />
          <ToggleRow label="Android lock-screen music controls" checked={prefs.androidMusicNotification} onChange={(v) => update({ androidMusicNotification: v })} />
        </section>

        {/* Community: MTU Space & Alumni */}
        <section className="p-5 rounded-3xl bg-card border border-border">
          <h2 className="text-sm font-bold flex items-center gap-2 mb-2">
            <GraduationCap className="w-4 h-4 text-sky-400" /> MTU Space &amp; Alumni
          </h2>
          <ToggleRow label="MTU Space updates" checked={prefs.notificationsMtuSpace} onChange={(v) => update({ notificationsMtuSpace: v })} />
          <ToggleRow label="Alumni announcements & replies" checked={prefs.notificationsAlumniSpace} onChange={(v) => update({ notificationsAlumniSpace: v })} />
          <ToggleRow label="Alumni events & reunions" checked={prefs.notificationsAlumniEvents} onChange={(v) => update({ notificationsAlumniEvents: v })} />
        </section>

        {/* Product Updates & Helpful Reminders */}
        <section className="p-5 rounded-3xl bg-card border border-border">
          <h2 className="text-sm font-bold flex items-center gap-2 mb-2">
            <Sparkles className="w-4 h-4 text-snap" /> Updates &amp; Helpful Reminders
          </h2>
          <ToggleRow label="Flick product updates" description="New features and What's New announcements" checked={prefs.notificationsProductUpdates} onChange={(v) => update({ notificationsProductUpdates: v })} />
          <ToggleRow label="Profile completion reminders" description="Stops automatically once your profile is complete" checked={prefs.notificationsEngagementProfile} onChange={(v) => update({ notificationsEngagementProfile: v })} />
          <ToggleRow label="Gentle posting reminders" description="Opt-in, capped at most once per day" checked={prefs.notificationsEngagementPosting} onChange={(v) => update({ notificationsEngagementPosting: v })} />
          <ToggleRow label="Catch-up reminders when away" checked={prefs.notificationsEngagementReengage} onChange={(v) => update({ notificationsEngagementReengage: v })} />
        </section>

        {/* Quiet Hours & Sound */}
        <section className="p-5 rounded-3xl bg-card border border-border space-y-3">
          <h2 className="text-sm font-bold flex items-center gap-2">
            <Moon className="w-4 h-4 text-indigo-400" /> Quiet Hours &amp; Sound
          </h2>
          <ToggleRow
            label="Enable Quiet Hours"
            description="Suppress non-urgent notifications during your chosen window"
            checked={quiet.quietHours}
            onChange={(v) => setQuiet((q) => ({ ...q, quietHours: v }))}
          />
          {quiet.quietHours && (
            <div className="flex items-center gap-3 text-xs pt-1">
              <label className="flex items-center gap-2">
                <span>From</span>
                <input
                  type="number"
                  min={0}
                  max={23}
                  value={quiet.quietFrom}
                  onChange={(e) => setQuiet((q) => ({ ...q, quietFrom: Math.max(0, Math.min(23, Number(e.target.value) || 0)) }))}
                  className="w-16 px-2 py-1 rounded-lg bg-secondary border border-border"
                />
                <span>:00</span>
              </label>
              <label className="flex items-center gap-2">
                <span>To</span>
                <input
                  type="number"
                  min={0}
                  max={23}
                  value={quiet.quietTo}
                  onChange={(e) => setQuiet((q) => ({ ...q, quietTo: Math.max(0, Math.min(23, Number(e.target.value) || 0)) }))}
                  className="w-16 px-2 py-1 rounded-lg bg-secondary border border-border"
                />
                <span>:00</span>
              </label>
            </div>
          )}
          <ToggleRow
            label="In-app notification sounds"
            checked={soundEnabled}
            onChange={(v) => {
              soundEngine.setSoundEnabled(v);
              setSoundEnabled(v);
            }}
          />
          <button
            type="button"
            onClick={openAndroidSystemSettings}
            className="w-full py-2.5 rounded-xl bg-secondary hover:bg-secondary/80 text-xs font-bold flex items-center justify-center gap-2 transition"
          >
            <Volume2 className="w-4 h-4 text-snap" />
            <span>Open Device Notification Channels (Android)</span>
          </button>
        </section>
      </div>
    </div>
  );
}
