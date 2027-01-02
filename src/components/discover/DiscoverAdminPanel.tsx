import { useCallback, useEffect, useState } from "react";
import {
  Activity,
  AlertTriangle,
  Ban,
  Database,
  Layers,
  Loader2,
  Plus,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Star,
  Trash2,
  Users,
} from "lucide-react";
import { toast } from "sonner";
import { useAuth } from "@/lib/auth";
import type { DiscoverAdminStatus } from "@/lib/discover/types";
import { resetDiscoverRecommendations } from "@/lib/discover/recommendationEngine";

export function DiscoverAdminPanel() {
  const { session } = useAuth();
  const [status, setStatus] = useState<DiscoverAdminStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [reportedVideos, setReportedVideos] = useState<
    Array<{ videoId: string; title: string; creator: string; reason: string; reportedAt: string }>
  >([]);
  const [newChannelId, setNewChannelId] = useState("");
  const [newChannelName, setNewChannelName] = useState("");
  const [newChannelCategory, setNewChannelCategory] = useState("Entertainment");
  const [newChannelRegion, setNewChannelRegion] = useState("Global");
  const [savingChannel, setSavingChannel] = useState(false);

  const authHeaders = useCallback((): HeadersInit => {
    const h: Record<string, string> = { "Content-Type": "application/json" };
    if (session?.access_token) h.Authorization = `Bearer ${session.access_token}`;
    return h;
  }, [session?.access_token]);

  const loadStatus = useCallback(async () => {
    try {
      const res = await fetch("/api/discover/admin/status", { headers: authHeaders() });
      if (res.ok) {
        const data = (await res.json()) as DiscoverAdminStatus;
        setStatus(data);
      } else {
        setStatus(null);
      }
    } catch {
      setStatus(null);
    }

    try {
      const rawReports = localStorage.getItem("flick:reported-discover-videos");
      if (rawReports) setReportedVideos(JSON.parse(rawReports));
    } catch {
      /* ignore */
    }

    setLoading(false);
  }, [authHeaders]);

  useEffect(() => {
    void loadStatus();
  }, [loadStatus]);

  const handleRefreshCache = async () => {
    setRefreshing(true);
    try {
      const res = await fetch("/api/discover/admin/refresh", {
        method: "POST",
        headers: authHeaders(),
      });
      if (!res.ok) throw new Error("Unauthorized");
      toast.success("Discover cache flushed and ready to re-ingest");
      await loadStatus();
    } catch {
      toast.error("Could not refresh Discover cache");
    } finally {
      setRefreshing(false);
    }
  };

  const handleAddChannel = async (e: React.FormEvent) => {
    e.preventDefault();
    const id = newChannelId.trim();
    const name = newChannelName.trim();
    if (!id.startsWith("UC") || !name) {
      toast.error("Enter a valid YouTube Channel ID (starts with UC) and name");
      return;
    }
    setSavingChannel(true);
    try {
      const res = await fetch("/api/discover/admin/channels", {
        method: "POST",
        headers: authHeaders(),
        body: JSON.stringify({
          action: "upsert",
          id,
          name,
          handle: `@${name.replace(/\s+/g, "")}`,
          category: newChannelCategory,
          region: newChannelRegion,
          featured: true,
        }),
      });
      if (!res.ok) throw new Error("Failed");
      toast.success(`Added ${name} to Discover sources`);
      setNewChannelId("");
      setNewChannelName("");
      await loadStatus();
    } catch {
      toast.error("Failed to save channel");
    } finally {
      setSavingChannel(false);
    }
  };

  const handleChannelAction = async (id: string, action: "toggle-block" | "toggle-feature" | "delete") => {
    try {
      const res = await fetch("/api/discover/admin/channels", {
        method: "POST",
        headers: authHeaders(),
        body: JSON.stringify({ action, id }),
      });
      if (!res.ok) throw new Error("Failed");
      toast.success("Source updated");
      await loadStatus();
    } catch {
      toast.error("Could not update channel");
    }
  };

  const handleResetAlgorithm = () => {
    resetDiscoverRecommendations();
    toast.success("Your local recommendation signals have been reset");
  };

  const handleClearReports = () => {
    localStorage.removeItem("flick:reported-discover-videos");
    setReportedVideos([]);
    toast.success("Reported queue cleared");
  };

  if (loading) {
    return (
      <div className="py-12 flex items-center justify-center gap-2 text-muted-foreground">
        <Loader2 className="w-5 h-5 animate-spin text-snap" />
        <span className="text-xs font-semibold">Loading Discover admin status…</span>
      </div>
    );
  }

  const quotaUsed = status?.quotaUsedEstimated || 0;
  const quotaLimit = status?.quotaLimitDaily || 10000;
  const quotaPercent = Math.min(100, Math.round((quotaUsed / quotaLimit) * 100));
  const searchUsed = status?.searchRequestsToday || 0;
  const searchLimit = status?.searchLimitDaily || 100;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 p-5 rounded-3xl bg-card border border-border">
        <div className="space-y-1">
          <div className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-snap">
            <ShieldCheck className="w-3.5 h-3.5" />
            <span>Content &amp; Source Manager</span>
          </div>
          <h2 className="text-xl font-display font-extrabold text-foreground">
            Discover Ingestion Controls
          </h2>
          <p className="text-xs text-muted-foreground">
            Manage YouTube channels, quota usage, cache freshness, and reported items.
          </p>
        </div>

        <button
          type="button"
          disabled={refreshing}
          onClick={() => void handleRefreshCache()}
          className="px-4 py-2 rounded-xl bg-snap text-snap-foreground text-xs font-bold flex items-center gap-1.5 hover:brightness-105 transition shadow-sm cursor-pointer disabled:opacity-50"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? "animate-spin" : ""}`} />
          <span>Flush &amp; Refresh Cache</span>
        </button>
      </div>

      {/* Metrics Row */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="p-4 rounded-2xl bg-card border border-border space-y-2">
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span className="font-semibold">YouTube API Quota</span>
            <Activity className="w-4 h-4 text-snap" />
          </div>
          <div className="text-2xl font-display font-extrabold text-foreground tabular-nums">
            {quotaUsed.toLocaleString()} / {quotaLimit.toLocaleString()}
          </div>
          <div className="w-full h-1.5 rounded-full bg-secondary overflow-hidden">
            <div
              className="h-full bg-snap rounded-full transition-all"
              style={{ width: `${Math.max(quotaUsed > 0 ? 2 : 0, quotaPercent)}%` }}
            />
          </div>
          <div className="text-[11px] text-muted-foreground">
            Search calls today: {searchUsed}/{searchLimit}
          </div>
        </div>

        <div className="p-4 rounded-2xl bg-card border border-border space-y-2">
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span className="font-semibold">Cached Videos</span>
            <Database className="w-4 h-4 text-emerald-500" />
          </div>
          <div className="text-2xl font-display font-extrabold text-foreground tabular-nums">
            {status?.cacheItemCount || 0}
          </div>
          <div className="text-[11px] text-muted-foreground">
            Across {status?.cachedCollections || 0} cached category feeds
          </div>
        </div>

        <div className="p-4 rounded-2xl bg-card border border-border space-y-2">
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span className="font-semibold">Categories</span>
            <Layers className="w-4 h-4 text-blue-500" />
          </div>
          <div className="text-2xl font-display font-extrabold text-foreground tabular-nums">
            {status?.categoriesCount || 27}
          </div>
          <div className="text-[11px] text-muted-foreground">
            API {status?.apiConfigured ? "connected server-side" : "in RSS fallback"}
          </div>
        </div>

        <div className="p-4 rounded-2xl bg-card border border-border space-y-2">
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span className="font-semibold">Discovery Channels</span>
            <Users className="w-4 h-4 text-amber-500" />
          </div>
          <div className="text-2xl font-display font-extrabold text-foreground tabular-nums">
            {status?.configuredChannelsCount || 0}
          </div>
          <div className="text-[11px] text-muted-foreground">
            {status?.blockedChannelsCount || 0} blocked sources
          </div>
        </div>
      </div>

      {/* Add Channel Form */}
      <form
        onSubmit={handleAddChannel}
        className="p-5 rounded-3xl bg-card border border-border space-y-3"
      >
        <h3 className="text-sm font-bold text-foreground flex items-center gap-2">
          <Plus className="w-4 h-4 text-snap" />
          <span>Add Discovery Channel</span>
        </h3>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5">
          <input
            type="text"
            value={newChannelId}
            onChange={(e) => setNewChannelId(e.target.value)}
            placeholder="Channel ID (UC...)"
            className="h-9 px-3 rounded-xl bg-secondary border border-border text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-snap"
          />
          <input
            type="text"
            value={newChannelName}
            onChange={(e) => setNewChannelName(e.target.value)}
            placeholder="Creator / Channel name"
            className="h-9 px-3 rounded-xl bg-secondary border border-border text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-snap"
          />
          <select
            value={newChannelCategory}
            onChange={(e) => setNewChannelCategory(e.target.value)}
            className="h-9 px-3 rounded-xl bg-secondary border border-border text-xs text-foreground focus:outline-none focus:ring-1 focus:ring-snap"
          >
            {[
              "Comedy",
              "Challenges",
              "Gaming",
              "Streamers",
              "Football",
              "Sports",
              "Music",
              "Entertainment",
              "Technology",
              "Science",
              "Education",
              "News",
              "Nigeria",
              "Africa",
            ].map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
          <select
            value={newChannelRegion}
            onChange={(e) => setNewChannelRegion(e.target.value)}
            className="h-9 px-3 rounded-xl bg-secondary border border-border text-xs text-foreground focus:outline-none focus:ring-1 focus:ring-snap"
          >
            <option value="Global">Global</option>
            <option value="NG">Nigeria</option>
            <option value="Africa">Africa</option>
            <option value="UK">UK</option>
            <option value="US">US</option>
          </select>
          <button
            type="submit"
            disabled={savingChannel}
            className="h-9 px-4 rounded-xl bg-foreground text-background text-xs font-bold hover:opacity-90 transition cursor-pointer disabled:opacity-50"
          >
            {savingChannel ? "Adding…" : "Add Channel"}
          </button>
        </div>
      </form>

      {/* Channel List */}
      {status?.channels && status.channels.length > 0 && (
        <div className="p-5 rounded-3xl bg-card border border-border space-y-3">
          <h3 className="text-sm font-bold text-foreground">
            Configured Channels ({status.channels.length})
          </h3>
          <div className="divide-y divide-border/60 max-h-72 overflow-y-auto no-scrollbar">
            {status.channels.map((ch) => (
              <div
                key={ch.id}
                className="py-2.5 flex items-center justify-between gap-3 text-xs"
              >
                <div className="min-w-0">
                  <div className="font-bold text-foreground truncate flex items-center gap-1.5">
                    <span className={ch.blocked ? "line-through opacity-50" : ""}>{ch.name}</span>
                    {ch.featured && !ch.blocked && (
                      <span className="text-[10px] font-semibold text-snap">Featured</span>
                    )}
                    {ch.blocked && (
                      <span className="text-[10px] font-semibold text-rose-500">Blocked</span>
                    )}
                  </div>
                  <div className="text-[11px] text-muted-foreground truncate font-mono">
                    {ch.handle} · {ch.category} · {ch.region}
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => void handleChannelAction(ch.id, "toggle-feature")}
                    title={ch.featured ? "Unfeature" : "Feature"}
                    className={`w-7 h-7 rounded-lg flex items-center justify-center border border-border transition cursor-pointer ${
                      ch.featured
                        ? "bg-snap/15 text-snap"
                        : "bg-secondary text-muted-foreground hover:text-foreground"
                    }`}
                  >
                    <Star className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleChannelAction(ch.id, "toggle-block")}
                    title={ch.blocked ? "Unblock source" : "Block source"}
                    className={`w-7 h-7 rounded-lg flex items-center justify-center border border-border transition cursor-pointer ${
                      ch.blocked
                        ? "bg-rose-500/15 text-rose-500"
                        : "bg-secondary text-muted-foreground hover:text-rose-500"
                    }`}
                  >
                    <Ban className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleChannelAction(ch.id, "delete")}
                    title="Remove channel"
                    className="w-7 h-7 rounded-lg flex items-center justify-center border border-border bg-secondary text-muted-foreground hover:text-rose-500 transition cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Ingestion Errors */}
      {status?.ingestionErrors && status.ingestionErrors.length > 0 && (
        <div className="p-5 rounded-3xl bg-card border border-amber-500/30 space-y-2">
          <div className="flex items-center gap-2 text-amber-500 text-sm font-bold">
            <AlertTriangle className="w-4 h-4" />
            <span>Recent Ingestion Warnings ({status.ingestionErrors.length})</span>
          </div>
          <div className="space-y-1.5 max-h-40 overflow-y-auto no-scrollbar">
            {status.ingestionErrors.map((err, idx) => (
              <div key={idx} className="text-[11px] font-mono text-muted-foreground">
                <span className="text-foreground font-semibold">{err.source}:</span> {err.message}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Moderation Reports */}
      <div className="p-5 rounded-3xl bg-card border border-border space-y-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-amber-500" />
            <h3 className="text-sm font-bold text-foreground">
              Reported Content ({reportedVideos.length})
            </h3>
          </div>
          {reportedVideos.length > 0 && (
            <button
              type="button"
              onClick={handleClearReports}
              className="px-3 py-1 rounded-xl bg-secondary hover:bg-secondary/80 text-xs font-semibold text-muted-foreground hover:text-foreground flex items-center gap-1 transition cursor-pointer"
            >
              <Trash2 className="w-3 h-3" />
              <span>Clear</span>
            </button>
          )}
        </div>

        {reportedVideos.length === 0 ? (
          <div className="py-5 text-center text-xs text-muted-foreground bg-secondary/30 rounded-2xl">
            No pending content reports.
          </div>
        ) : (
          <div className="space-y-2 max-h-56 overflow-y-auto no-scrollbar">
            {reportedVideos.map((r, i) => (
              <div
                key={i}
                className="p-3 rounded-2xl bg-secondary/50 border border-border/60 flex items-center justify-between gap-3 text-xs"
              >
                <div className="min-w-0">
                  <div className="font-bold text-foreground truncate">{r.title}</div>
                  <div className="text-muted-foreground truncate">
                    {r.creator} · <span className="text-rose-400">{r.reason}</span>
                  </div>
                </div>
                <div className="text-[10px] text-muted-foreground shrink-0 font-mono">
                  {new Date(r.reportedAt).toLocaleDateString()}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Reset Local Signals */}
      <div className="p-5 rounded-3xl bg-card border border-border flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
        <div>
          <h3 className="text-sm font-bold text-foreground">Recommendation Engine Reset</h3>
          <p className="text-xs text-muted-foreground">
            Clear locally tracked watch history, affinity scores, and exposure penalties.
          </p>
        </div>
        <button
          type="button"
          onClick={handleResetAlgorithm}
          className="px-4 py-2 rounded-xl bg-secondary hover:bg-secondary/80 border border-border text-foreground text-xs font-semibold flex items-center gap-1.5 transition cursor-pointer"
        >
          <RotateCcw className="w-3.5 h-3.5" />
          <span>Reset Signals</span>
        </button>
      </div>
    </div>
  );
}
