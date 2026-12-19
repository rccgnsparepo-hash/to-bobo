import { useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  AreaChart,
  Area,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  Cell,
} from "recharts";
import {
  TrendingUp,
  Hash,
  Layers,
  RefreshCw,
  ArrowUpRight,
  AlertCircle,
  Radio,
  Sparkles,
} from "lucide-react";
import { useTrendActivity } from "@/hooks/useTrendActivity";
import {
  type TrendDimension,
  type TrendItem,
  type TrendWindow,
} from "@/lib/trends/trendService";

export interface TrendDashboardProps {
  compact?: boolean;
  defaultWindow?: TrendWindow;
  defaultDimension?: TrendDimension;
  onSelectTag?: (tagOrTopic: string) => void;
}

const WINDOWS: { value: TrendWindow; label: string }[] = [
  { value: "24h", label: "24h" },
  { value: "7d", label: "7d" },
  { value: "30d", label: "30d" },
];

interface CustomTooltipPayloadItem {
  dataKey?: string;
  name?: string;
  value?: number | string;
  color?: string;
}

function TrendTooltip({
  active,
  payload,
  label,
  labelMap,
}: {
  active?: boolean;
  payload?: CustomTooltipPayloadItem[];
  label?: string;
  labelMap: Map<string, string>;
}) {
  if (!active || !payload || payload.length === 0) return null;

  return (
    <div className="rounded-xl border border-border bg-neutral-950/95 px-3 py-2 text-xs shadow-xl backdrop-blur-md">
      <div className="font-mono text-[11px] font-semibold text-foreground mb-1.5 border-b border-border/60 pb-1">
        {label}
      </div>
      <div className="space-y-1">
        {payload.map((entry) => {
          const key = String(entry.dataKey || entry.name || "");
          const display = labelMap.get(key) || entry.name || key;
          const val = Number(entry.value ?? 0);
          return (
            <div key={key} className="flex items-center justify-between gap-4">
              <div className="flex items-center gap-1.5 min-w-0">
                <span
                  className="w-2 h-2 rounded-xs shrink-0"
                  style={{ backgroundColor: entry.color || "#c5e863" }}
                />
                <span className="text-muted-foreground truncate max-w-[140px]">
                  {display}
                </span>
              </div>
              <span className="font-mono tabular-nums font-semibold text-foreground">
                {val.toLocaleString()}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function TrendDashboard({
  compact = false,
  defaultWindow = "7d",
  defaultDimension = "hashtags",
  onSelectTag,
}: TrendDashboardProps) {
  const navigate = useNavigate();
  const [windowRange, setWindowRange] = useState<TrendWindow>(defaultWindow);
  const [dimension, setDimension] = useState<TrendDimension>(defaultDimension);
  const [focusedId, setFocusedId] = useState<string | null>(null);

  const { data, isLoading, isFetching, isError, error, refetch, liveStatus, refresh } =
    useTrendActivity(windowRange);

  const items: TrendItem[] = useMemo(() => {
    if (!data) return [];
    return dimension === "hashtags" ? data.hashtags : data.topics;
  }, [data, dimension]);

  const seriesData = useMemo(() => {
    if (!data) return [];
    return dimension === "hashtags" ? data.hashtagSeries : data.topicSeries;
  }, [data, dimension]);

  const visibleSeriesItems = useMemo(() => {
    const top = items.slice(0, 4);
    if (focusedId) {
      const matched = items.find((i) => i.id === focusedId);
      if (matched) return [matched];
    }
    return top;
  }, [items, focusedId]);

  const labelMap = useMemo(() => {
    const map = new Map<string, string>();
    items.forEach((item) => map.set(item.id, item.label));
    map.set("totalMentions", "All posts");
    map.set("mentions", "Mentions");
    map.set("engagementScore", "Engagement");
    return map;
  }, [items]);

  const barData = useMemo(() => {
    return items.slice(0, compact ? 5 : 6).map((item) => ({
      id: item.id,
      name: item.label.length > 14 ? `${item.label.slice(0, 13)}…` : item.label,
      fullLabel: item.label,
      mentions: item.mentions,
      engagementScore: item.engagementScore,
      color: item.color,
    }));
  }, [items, compact]);

  const handleDimensionChange = (next: TrendDimension) => {
    setDimension(next);
    setFocusedId(null);
  };

  const handleWindowChange = (next: TrendWindow) => {
    setWindowRange(next);
    setFocusedId(null);
  };

  const handleExploreItem = (item: TrendItem) => {
    const queryTerm =
      item.dimension === "hashtags"
        ? item.label
        : item.label.split("&")[0].trim();
    if (onSelectTag) {
      onSelectTag(queryTerm);
      return;
    }
    navigate(`/explore?q=${encodeURIComponent(queryTerm)}`);
  };

  const toggleFocus = (id: string) => {
    setFocusedId((prev) => (prev === id ? null : id));
  };

  const lastSyncedLabel = useMemo(() => {
    if (!data?.fetchedAt) return "";
    return new Date(data.fetchedAt).toLocaleTimeString(undefined, {
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
  }, [data?.fetchedAt]);

  return (
    <section
      aria-label="Trend Dashboard"
      className="bg-card border border-border rounded-3xl overflow-hidden"
    >
      {/* Header Bar */}
      <div className="px-5 py-4 flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between border-b border-border/60">
        <div className="min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <TrendingUp className="w-4 h-4 text-snap shrink-0" />
            <h3 className="font-display text-base sm:text-lg font-bold tracking-tight text-foreground">
              Trend Dashboard
            </h3>
            <span className="text-[11px] font-mono tabular-nums text-muted-foreground flex items-center gap-1.5">
              <span aria-hidden="true">·</span>
              <Radio
                className={`w-3 h-3 ${
                  liveStatus === "live"
                    ? "text-emerald-400"
                    : liveStatus === "connecting"
                      ? "text-amber-400"
                      : "text-muted-foreground"
                }`}
              />
              <span>
                {liveStatus === "live"
                  ? "Realtime"
                  : liveStatus === "connecting"
                    ? "Connecting"
                    : "Synced"}
              </span>
              {lastSyncedLabel && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>{lastSyncedLabel}</span>
                </>
              )}
            </span>
          </div>
          <p className="text-xs text-muted-foreground mt-0.5">
            Live hashtag & topic momentum computed from Flick posts and engagement.
          </p>
        </div>

        {/* Interactive Filter Controls */}
        <div className="flex items-center gap-2 flex-wrap">
          <div
            role="group"
            aria-label="Trend dimension"
            className="inline-flex items-center bg-secondary/80 p-0.5 rounded-xl border border-border"
          >
            <button
              type="button"
              onClick={() => handleDimensionChange("hashtags")}
              className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-semibold transition whitespace-nowrap shrink-0 ${
                dimension === "hashtags"
                  ? "bg-snap text-snap-foreground"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              <Hash className="w-3.5 h-3.5" />
              <span>Hashtags</span>
            </button>
            <button
              type="button"
              onClick={() => handleDimensionChange("topics")}
              className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-semibold transition whitespace-nowrap shrink-0 ${
                dimension === "topics"
                  ? "bg-snap text-snap-foreground"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              <Layers className="w-3.5 h-3.5" />
              <span>Topics</span>
            </button>
          </div>

          <div
            role="group"
            aria-label="Time window"
            className="inline-flex items-center bg-secondary/80 p-0.5 rounded-xl border border-border"
          >
            {WINDOWS.map((w) => (
              <button
                key={w.value}
                type="button"
                onClick={() => handleWindowChange(w.value)}
                className={`px-2.5 py-1.5 rounded-lg text-xs font-mono font-semibold transition whitespace-nowrap shrink-0 ${
                  windowRange === w.value
                    ? "bg-foreground text-background"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                {w.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => void refresh()}
            disabled={isFetching}
            aria-label="Refresh trend dashboard"
            title="Refresh trend data"
            className="p-2 rounded-xl bg-secondary/70 hover:bg-secondary border border-border text-muted-foreground hover:text-foreground transition disabled:opacity-50 shrink-0"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isFetching ? "animate-spin text-snap" : ""}`} />
          </button>
        </div>
      </div>

      {/* Loading Skeleton State */}
      {isLoading && (
        <div className="p-5 space-y-5 animate-pulse" aria-busy="true">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 pb-4 border-b border-border/50">
            {[1, 2, 3, 4].map((idx) => (
              <div key={idx} className="space-y-2">
                <div className="h-3 w-20 bg-muted/60 rounded" />
                <div className="h-6 w-16 bg-muted/80 rounded" />
              </div>
            ))}
          </div>
          <div className="h-[230px] w-full rounded-xl bg-muted/30" />
          <div className="space-y-2.5">
            {[1, 2, 3].map((row) => (
              <div key={row} className="h-10 w-full rounded-lg bg-muted/30" />
            ))}
          </div>
        </div>
      )}

      {/* Error State with Retry */}
      {!isLoading && isError && (
        <div className="p-6 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 text-xs">
          <div className="flex items-start gap-2.5 text-destructive">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <div>
              <p className="font-semibold text-foreground">Unable to load live trend activity</p>
              <p className="text-muted-foreground mt-0.5">
                {error?.message || "Connection interrupted while querying recent posts."}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void refetch()}
            className="px-3.5 py-2 rounded-xl bg-snap text-snap-foreground font-semibold text-xs whitespace-nowrap shrink-0 flex items-center gap-1.5"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Retry</span>
          </button>
        </div>
      )}

      {/* Empty State */}
      {!isLoading && !isError && data && items.length === 0 && (
        <div className="p-8 text-center space-y-3">
          <Sparkles className="w-6 h-6 text-snap mx-auto" />
          <div className="space-y-1">
            <h4 className="font-display text-sm font-bold text-foreground">
              No {dimension === "hashtags" ? "hashtags" : "topic activity"} found in the last{" "}
              {windowRange}
            </h4>
            <p className="text-xs text-muted-foreground max-w-md mx-auto">
              {dimension === "hashtags"
                ? "Post a flick with a #hashtag (such as #FlickVibes or #CampusCreatives) or expand the time window to see trend velocity."
                : "No posts were published in this time range yet. Expand to 30d or publish a new flick."}
            </p>
          </div>
          <div className="flex items-center justify-center gap-2 pt-1 flex-wrap">
            {windowRange !== "30d" && (
              <button
                type="button"
                onClick={() => handleWindowChange("30d")}
                className="px-3.5 py-2 rounded-xl bg-secondary hover:bg-secondary/80 border border-border text-xs font-semibold text-foreground whitespace-nowrap shrink-0"
              >
                Expand to 30d
              </button>
            )}
            {dimension === "hashtags" && data.topics.length > 0 && (
              <button
                type="button"
                onClick={() => handleDimensionChange("topics")}
                className="px-3.5 py-2 rounded-xl bg-secondary hover:bg-secondary/80 border border-border text-xs font-semibold text-foreground whitespace-nowrap shrink-0"
              >
                View Topics ({data.topics.length})
              </button>
            )}
            <button
              type="button"
              onClick={() => navigate("/stories/new")}
              className="px-3.5 py-2 rounded-xl bg-snap text-snap-foreground text-xs font-bold whitespace-nowrap shrink-0"
            >
              Create Flick
            </button>
          </div>
        </div>
      )}

      {/* Populated Dashboard */}
      {!isLoading && !isError && data && items.length > 0 && (
        <div className="divide-y divide-border/60">
          {/* Summary Strip (Single elevation, hairline dividers, tabular-nums) */}
          <div className="grid grid-cols-2 lg:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-border/50">
            <div className="px-5 py-3.5">
              <div className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                Posts Analyzed
              </div>
              <div className="text-xl font-display font-bold tabular-nums text-foreground mt-0.5">
                {data.totalPostsAnalyzed.toLocaleString()}
              </div>
              <div className="text-[11px] text-muted-foreground font-mono tabular-nums">
                Last {windowRange}
              </div>
            </div>

            <div className="px-5 py-3.5">
              <div className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                {dimension === "hashtags" ? "Active Hashtags" : "Active Topics"}
              </div>
              <div className="text-xl font-display font-bold tabular-nums text-snap mt-0.5">
                {(dimension === "hashtags"
                  ? data.activeHashtagsCount
                  : data.topics.length
                ).toLocaleString()}
              </div>
              <div className="text-[11px] text-muted-foreground font-mono tabular-nums">
                {dimension === "hashtags"
                  ? `${data.totalHashtagMentions.toLocaleString()} mentions`
                  : `${items[0]?.label || "—"}`}
              </div>
            </div>

            <div className="px-5 py-3.5">
              <div className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                Peak Activity
              </div>
              <div className="text-xl font-display font-bold tabular-nums text-foreground mt-0.5 truncate">
                {data.peakWindowLabel}
              </div>
              <div className="text-[11px] text-muted-foreground truncate">
                Highest engagement bucket
              </div>
            </div>

            <div className="px-5 py-3.5">
              <div className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                Total Engagement
              </div>
              <div className="text-xl font-display font-bold tabular-nums text-emerald-400 mt-0.5">
                {data.totalEngagement.toLocaleString()}
              </div>
              <div className="text-[11px] text-muted-foreground">
                Likes, replies & reshares
              </div>
            </div>
          </div>

          {/* Recharts Visualizations */}
          <div
            className={`p-5 grid gap-6 ${
              compact ? "grid-cols-1" : "grid-cols-1 lg:grid-cols-12"
            }`}
          >
            {/* Primary Time-Series Area Chart */}
            <div className={`${compact ? "" : "lg:col-span-7"} min-w-0 space-y-3`}>
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div>
                  <h4 className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
                    {dimension === "hashtags" ? "Hashtag Velocity" : "Topic Velocity"} ({windowRange})
                  </h4>
                  <p className="text-[11px] text-muted-foreground">
                    {focusedId
                      ? `Filtered to ${items.find((i) => i.id === focusedId)?.label || ""}`
                      : "Top active streams over time · Click a series below to isolate"}
                  </p>
                </div>
                {focusedId && (
                  <button
                    type="button"
                    onClick={() => setFocusedId(null)}
                    className="text-[11px] font-semibold text-snap hover:underline whitespace-nowrap shrink-0"
                  >
                    Show all
                  </button>
                )}
              </div>

              <div className="w-full h-[230px] min-w-0">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart
                    data={seriesData}
                    margin={{ top: 8, right: 8, left: -20, bottom: 0 }}
                  >
                    <defs>
                      {visibleSeriesItems.map((item) => (
                        <linearGradient
                          key={`grad-${item.id}`}
                          id={`trend-grad-${item.id.replace(/[^a-zA-Z0-9_-]/g, "")}`}
                          x1="0"
                          y1="0"
                          x2="0"
                          y2="1"
                        >
                          <stop offset="5%" stopColor={item.color} stopOpacity={0.35} />
                          <stop offset="95%" stopColor={item.color} stopOpacity={0.02} />
                        </linearGradient>
                      ))}
                    </defs>
                    <CartesianGrid
                      stroke="rgba(255,255,255,0.06)"
                      strokeDasharray="3 3"
                      vertical={false}
                    />
                    <XAxis
                      dataKey="label"
                      tick={{ fill: "rgba(255,255,255,0.5)", fontSize: 11 }}
                      axisLine={false}
                      tickLine={false}
                      minTickGap={16}
                    />
                    <YAxis
                      allowDecimals={false}
                      tick={{ fill: "rgba(255,255,255,0.5)", fontSize: 11 }}
                      axisLine={false}
                      tickLine={false}
                    />
                    <Tooltip
                      content={<TrendTooltip labelMap={labelMap} />}
                      cursor={{ stroke: "rgba(197,232,99,0.35)", strokeWidth: 1 }}
                    />
                    {visibleSeriesItems.map((item) => {
                      const safeId = item.id.replace(/[^a-zA-Z0-9_-]/g, "");
                      return (
                        <Area
                          key={item.id}
                          type="monotone"
                          dataKey={item.id}
                          name={item.label}
                          stroke={item.color}
                          strokeWidth={2}
                          fillOpacity={1}
                          fill={`url(#trend-grad-${safeId})`}
                          activeDot={{ r: 4, strokeWidth: 0, fill: item.color }}
                        />
                      );
                    })}
                  </AreaChart>
                </ResponsiveContainer>
              </div>

              {/* Interactive Series Legend */}
              <div className="flex items-center gap-3 flex-wrap pt-1">
                {items.slice(0, 4).map((item) => {
                  const isFocused = focusedId === item.id;
                  const isDimmed = focusedId !== null && !isFocused;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => toggleFocus(item.id)}
                      className={`inline-flex items-center gap-1.5 text-xs transition whitespace-nowrap ${
                        isDimmed ? "opacity-40 hover:opacity-80" : "opacity-100"
                      } ${isFocused ? "text-snap font-semibold" : "text-muted-foreground hover:text-foreground"}`}
                    >
                      <span
                        className="w-2.5 h-2.5 rounded-xs shrink-0"
                        style={{ backgroundColor: item.color }}
                      />
                      <span className="font-medium">{item.label}</span>
                      <span className="font-mono tabular-nums text-[11px] opacity-75">
                        {item.mentions}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Secondary Bar Chart: Volume vs Engagement */}
            {!compact && (
              <div className="lg:col-span-5 min-w-0 space-y-3 lg:border-l lg:border-border/50 lg:pl-6">
                <div>
                  <h4 className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
                    Volume & Engagement
                  </h4>
                  <p className="text-[11px] text-muted-foreground">
                    Click a bar to focus its activity curve
                  </p>
                </div>

                <div className="w-full h-[230px] min-w-0">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart
                      data={barData}
                      margin={{ top: 8, right: 8, left: -20, bottom: 0 }}
                    >
                      <CartesianGrid
                        stroke="rgba(255,255,255,0.06)"
                        strokeDasharray="3 3"
                        vertical={false}
                      />
                      <XAxis
                        dataKey="name"
                        tick={{ fill: "rgba(255,255,255,0.5)", fontSize: 10 }}
                        axisLine={false}
                        tickLine={false}
                        interval={0}
                      />
                      <YAxis
                        allowDecimals={false}
                        tick={{ fill: "rgba(255,255,255,0.5)", fontSize: 11 }}
                        axisLine={false}
                        tickLine={false}
                      />
                      <Tooltip
                        content={<TrendTooltip labelMap={labelMap} />}
                        cursor={{ fill: "rgba(255,255,255,0.04)" }}
                      />
                      <Bar
                        dataKey="mentions"
                        name="Mentions"
                        radius={[4, 4, 0, 0]}
                        className="cursor-pointer"
                        onClick={(entry) => {
                          if (entry && typeof entry.id === "string") {
                            toggleFocus(entry.id);
                          }
                        }}
                      >
                        {barData.map((entry) => (
                          <Cell
                            key={entry.id}
                            fill={entry.color}
                            fillOpacity={
                              focusedId === null || focusedId === entry.id ? 0.9 : 0.25
                            }
                          />
                        ))}
                      </Bar>
                      <Bar
                        dataKey="engagementScore"
                        name="Engagement"
                        fill="rgba(255,255,255,0.22)"
                        radius={[4, 4, 0, 0]}
                      />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </div>
            )}
          </div>

          {/* Interactive Trending Breakdown Rows */}
          <div className="px-5 py-3.5 space-y-2">
            <div className="flex items-center justify-between text-[11px] font-medium uppercase tracking-wider text-muted-foreground pb-1">
              <span>
                Top {dimension === "hashtags" ? "Hashtags" : "Topics"} ({items.length})
              </span>
              <span>Mentions · Velocity</span>
            </div>
            <div className="divide-y divide-border/40">
              {items.slice(0, compact ? 5 : 8).map((item, idx) => {
                const isFocused = focusedId === item.id;
                const velText =
                  item.velocityPct === null
                    ? "New"
                    : item.velocityPct > 0
                      ? `+${item.velocityPct}%`
                      : `${item.velocityPct}%`;
                const velPositive = item.velocityPct !== null && item.velocityPct > 0;

                return (
                  <div
                    key={item.id}
                    className={`py-2.5 flex items-center justify-between gap-3 transition rounded-lg px-1.5 -mx-1.5 ${
                      isFocused ? "bg-snap/10" : "hover:bg-secondary/40"
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => toggleFocus(item.id)}
                      className="flex items-center gap-3 min-w-0 flex-1 text-left"
                    >
                      <span className="w-5 text-xs font-mono tabular-nums text-muted-foreground shrink-0">
                        {idx + 1}
                      </span>
                      <span
                        className="w-1 h-6 rounded-full shrink-0"
                        style={{ backgroundColor: item.color }}
                      />
                      <div className="min-w-0">
                        <div className="text-sm font-semibold text-foreground truncate">
                          {item.label}
                        </div>
                        <div className="text-[11px] text-muted-foreground font-mono tabular-nums truncate">
                          {item.likes} likes · {item.comments} replies · {item.reshares} reshares
                        </div>
                      </div>
                    </button>

                    <div className="flex items-center gap-3 shrink-0">
                      <div className="text-right font-mono tabular-nums">
                        <div className="text-xs font-semibold text-foreground">
                          {item.mentions.toLocaleString()}
                        </div>
                        <div
                          className={`text-[11px] font-medium ${
                            velPositive
                              ? "text-emerald-400"
                              : item.velocityPct === null
                                ? "text-snap"
                                : "text-muted-foreground"
                          }`}
                        >
                          {velText}
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={() => handleExploreItem(item)}
                        aria-label={`Explore ${item.label}`}
                        title={`Explore ${item.label}`}
                        className="p-1.5 rounded-lg hover:bg-secondary text-muted-foreground hover:text-snap transition shrink-0"
                      >
                        <ArrowUpRight className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
