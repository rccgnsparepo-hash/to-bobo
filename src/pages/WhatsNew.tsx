import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { ArrowLeft, ArrowRight, Bell, CheckCircle2, Sparkles, Plus } from "lucide-react";
import { toast } from "sonner";
import { useAppPrefs } from "@/lib/appPrefs";
import { useAuth } from "@/lib/auth";
import {
  fetchProductUpdates,
  markWhatsNewSeen,
  publishProductUpdate,
  type ProductUpdateItem,
} from "@/lib/updates/productUpdates";

export default function WhatsNewPage() {
  const { prefs, update } = useAppPrefs();
  const { profile } = useAuth();
  const [items, setItems] = useState<ProductUpdateItem[]>([]);
  const [source, setSource] = useState<"supabase" | "local">("local");
  const [showAdminComposer, setShowAdminComposer] = useState(false);

  const [version, setVersion] = useState("2027.2");
  const [title, setTitle] = useState("");
  const [summary, setSummary] = useState("");
  const [category, setCategory] = useState<ProductUpdateItem["category"]>("feature");
  const [stepsRaw, setStepsRaw] = useState("");
  const [deepLink, setDeepLink] = useState("/");
  const [ctaLabel, setCtaLabel] = useState("Explore");

  useEffect(() => {
    void (async () => {
      const res = await fetchProductUpdates();
      setItems(res.items);
      setSource(res.source);
      if (res.items[0]?.id) markWhatsNewSeen(res.items[0].id);
    })();
  }, []);

  const canPublish = Boolean(profile?.is_verified);

  const handlePublish = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim() || !summary.trim()) return;
    const howToSteps = stepsRaw
      .split("\n")
      .map((s) => s.trim())
      .filter(Boolean);
    const { item, persistedRemote } = await publishProductUpdate({
      version: version.trim() || "2027.x",
      title: title.trim(),
      summary: summary.trim(),
      category,
      howToSteps,
      deepLink: deepLink.trim().startsWith("/") ? deepLink.trim() : "/",
      ctaLabel: ctaLabel.trim() || "Open",
    });
    setItems((prev) => [item, ...prev]);
    setTitle("");
    setSummary("");
    setStepsRaw("");
    setShowAdminComposer(false);
    toast.success(persistedRemote ? "Update published to all users." : "Saved locally (migration pending).");
  };

  return (
    <div className="min-h-screen bg-background text-foreground pb-24">
      <div className="max-w-3xl mx-auto px-4 py-6 space-y-6">
        <header className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <Link
              to="/"
              className="w-9 h-9 rounded-full bg-secondary grid place-items-center hover:bg-secondary/80 transition"
              aria-label="Back"
            >
              <ArrowLeft className="w-4 h-4" />
            </Link>
            <div>
              <h1 className="font-display text-2xl font-bold flex items-center gap-2">
                <Sparkles className="w-5 h-5 text-snap" />
                <span>What&apos;s New on Flick</span>
              </h1>
              <p className="text-xs text-muted-foreground">
                Feature highlights, guides, and release history
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => update({ notificationsProductUpdates: !prefs.notificationsProductUpdates })}
            className={`px-3 py-1.5 rounded-full text-xs font-semibold border flex items-center gap-1.5 transition ${
              prefs.notificationsProductUpdates
                ? "bg-snap/15 border-snap/40 text-foreground"
                : "bg-secondary border-border text-muted-foreground"
            }`}
          >
            <Bell className="w-3.5 h-3.5" />
            <span>{prefs.notificationsProductUpdates ? "Alerts On" : "Alerts Off"}</span>
          </button>
        </header>

        {canPublish && (
          <div className="flex justify-end">
            <button
              type="button"
              onClick={() => setShowAdminComposer((v) => !v)}
              className="px-3.5 py-2 rounded-xl bg-secondary hover:bg-secondary/80 text-xs font-bold flex items-center gap-1.5"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>{showAdminComposer ? "Close Composer" : "Publish Release Note"}</span>
            </button>
          </div>
        )}

        {showAdminComposer && (
          <form onSubmit={handlePublish} className="p-4 rounded-2xl bg-card border border-border space-y-3">
            <div className="grid grid-cols-2 gap-2">
              <input value={version} onChange={(e) => setVersion(e.target.value)} placeholder="Version" className="px-3 py-2 rounded-xl bg-secondary text-sm" />
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value as ProductUpdateItem["category"])}
                className="px-3 py-2 rounded-xl bg-secondary text-sm"
              >
                <option value="feature">Feature</option>
                <option value="improvement">Improvement</option>
                <option value="fix">Fix</option>
                <option value="community">Community</option>
              </select>
            </div>
            <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Update headline" className="w-full px-3 py-2 rounded-xl bg-secondary text-sm" />
            <textarea value={summary} onChange={(e) => setSummary(e.target.value)} placeholder="What changed and why it matters" rows={3} className="w-full px-3 py-2 rounded-xl bg-secondary text-sm" />
            <textarea value={stepsRaw} onChange={(e) => setStepsRaw(e.target.value)} placeholder="How to use (one step per line)" rows={3} className="w-full px-3 py-2 rounded-xl bg-secondary text-sm" />
            <div className="grid grid-cols-2 gap-2">
              <input value={deepLink} onChange={(e) => setDeepLink(e.target.value)} placeholder="/settings/notifications" className="px-3 py-2 rounded-xl bg-secondary text-sm" />
              <input value={ctaLabel} onChange={(e) => setCtaLabel(e.target.value)} placeholder="Button label" className="px-3 py-2 rounded-xl bg-secondary text-sm" />
            </div>
            <button type="submit" className="px-4 py-2 rounded-xl bg-snap text-snap-foreground font-bold text-xs">
              Publish Update
            </button>
          </form>
        )}

        <div className="space-y-4">
          {items.map((item) => (
            <article key={item.id} className="p-5 rounded-3xl bg-card border border-border space-y-3">
              <div className="flex items-center justify-between gap-2 text-[11px]">
                <div className="flex items-center gap-2">
                  <span className="font-mono font-bold text-snap">v{item.version}</span>
                  <span className="uppercase tracking-wider font-semibold text-muted-foreground">
                    {item.category}
                  </span>
                </div>
                <span className="text-muted-foreground">
                  {new Date(item.publishedAt).toLocaleDateString()}
                </span>
              </div>
              <h2 className="text-lg font-display font-bold">{item.title}</h2>
              <p className="text-sm text-muted-foreground leading-relaxed">{item.summary}</p>
              {item.howToSteps.length > 0 && (
                <ul className="space-y-1.5 pt-1">
                  {item.howToSteps.map((step, idx) => (
                    <li key={idx} className="flex items-start gap-2 text-xs text-foreground/90">
                      <CheckCircle2 className="w-3.5 h-3.5 text-snap shrink-0 mt-0.5" />
                      <span>{step}</span>
                    </li>
                  ))}
                </ul>
              )}
              <div className="pt-2">
                <Link
                  to={item.deepLink}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-snap text-snap-foreground text-xs font-bold hover:brightness-105 transition"
                >
                  <span>{item.ctaLabel}</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </Link>
              </div>
            </article>
          ))}
        </div>

        <p className="text-[11px] text-muted-foreground text-center">
          Showing {source === "supabase" ? "cloud-synced" : "built-in"} release history.
        </p>
      </div>
    </div>
  );
}
