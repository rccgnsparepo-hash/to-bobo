import { useState } from "react";
import { createPortal } from "react-dom";
import { motion, AnimatePresence } from "framer-motion";
import {
  X,
  Eye,
  Search,
  Sparkles,
  Radio,
} from "lucide-react";
import { Avatar } from "@/components/Avatar";
import { formatDistanceToNowStrict } from "date-fns";
import { Link } from "react-router-dom";
import type { StoryViewsData } from "@/lib/storyViews";
import { useStoryThemePalette } from "@/lib/storyTheme";

function formatRealtimeViewedAt(viewedAt: string): string {
  try {
    const vTime = new Date(viewedAt).getTime();
    const now = Date.now();
    const diffSec = Math.max(0, Math.floor((now - vTime) / 1000));

    if (diffSec < 45) {
      return "Just now";
    }
    if (diffSec < 3600) {
      return `${Math.floor(diffSec / 60)}m ago`;
    }
    if (diffSec < 86400) {
      return `${Math.floor(diffSec / 3600)}h ago`;
    }
    return `${formatDistanceToNowStrict(new Date(viewedAt))} ago`;
  } catch {
    return "Recently";
  }
}

export function StoryViewersOverlay({
  open,
  onClose,
  viewsData,
  storyCaption,
  storyMediaUrl,
  storyCreatedAt,
  storyAuthorId,
}: {
  open: boolean;
  onClose: () => void;
  viewsData: StoryViewsData;
  storyCaption?: string | null;
  storyMediaUrl?: string;
  storyCreatedAt: string;
  storyAuthorId?: string;
}) {
  const palette = useStoryThemePalette();
  const [query, setQuery] = useState("");
  const [activeTab, setActiveTab] = useState<"all" | "reactions">("all");

  // Viewers list — never include the author
  const realViewers = (viewsData.viewers || []).filter((v) => {
    if (!v || !v.id) return false;
    if (storyAuthorId && v.id === storyAuthorId) return false;
    return true;
  });

  const filteredViewers = realViewers.filter((v) => {
    if (activeTab === "reactions" && !v.reaction) return false;
    if (!query.trim()) return true;
    const q = query.trim().toLowerCase();
    return (
      v.display_name.toLowerCase().includes(q) ||
      v.handle.toLowerCase().includes(q)
    );
  });

  const realCount = realViewers.length;
  const totalReactionsCount = realViewers.filter((v) => Boolean(v.reaction)).length;

  const content = (
    <AnimatePresence>
      {open && (
        <div className="fixed inset-0 z-[10010] flex items-end justify-center pointer-events-auto">
          {/* Backdrop blur */}
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={onClose}
            className="absolute inset-0 bg-black/60 backdrop-blur-md"
          />

          {/* Bottom Sheet Drawer */}
          <motion.div
            initial={{ y: "100%" }}
            animate={{ y: 0 }}
            exit={{ y: "100%" }}
            transition={{ type: "spring", stiffness: 380, damping: 34 }}
            drag="y"
            dragConstraints={{ top: 0 }}
            dragElastic={0.2}
            onDragEnd={(_, info) => {
              if (info.offset.y > 100 || info.velocity.y > 400) {
                onClose();
              }
            }}
            className="relative w-full max-w-lg rounded-t-[32px] overflow-hidden flex flex-col max-h-[82dvh] shadow-2xl z-10"
            style={{
              backgroundColor: palette.surfaceBg,
              color: palette.surfaceText,
              borderTop: `1px solid ${palette.surfaceBorder}`,
            }}
          >
            {/* Grab handle indicator */}
            <div className="pt-3 pb-1 flex justify-center cursor-grab active:cursor-grabbing">
              <div
                className="w-12 h-1.5 rounded-full opacity-35"
                style={{ backgroundColor: palette.surfaceMutedText }}
              />
            </div>

            {/* Header */}
            <div
              className="px-5 py-3 flex items-center justify-between"
              style={{ borderBottom: `1px solid ${palette.surfaceBorder}` }}
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <div
                  className="w-9 h-9 rounded-full flex items-center justify-center shrink-0"
                  style={{
                    backgroundColor: palette.pillBg,
                    border: `1px solid ${palette.pillBorder}`,
                    color: palette.accentHex,
                  }}
                >
                  <Eye className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <h3 className="font-display text-base font-bold tracking-tight truncate">
                      Story Viewers
                    </h3>
                    <span
                      className="px-2 py-0.5 rounded-full text-xs font-black shrink-0"
                      style={palette.ctaStyle}
                    >
                      {realCount}
                    </span>
                    <span
                      className="flex items-center gap-1 text-[10px] font-semibold px-1.5 py-0.5 rounded-full shrink-0"
                      style={{
                        backgroundColor: palette.pillBg,
                        color: palette.accentHex,
                        border: `1px solid ${palette.pillBorder}`,
                      }}
                    >
                      <span
                        className="w-1.5 h-1.5 rounded-full"
                        style={{ backgroundColor: palette.accentHex }}
                      />
                      Views
                    </span>
                  </div>
                  <p className="text-[11px] truncate" style={{ color: palette.surfaceMutedText }}>
                    Seen by {realCount} {realCount === 1 ? "person" : "people"} · Posted {formatDistanceToNowStrict(new Date(storyCreatedAt))} ago
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={onClose}
                className="w-9 h-9 rounded-full flex items-center justify-center transition cursor-pointer shrink-0"
                style={{
                  backgroundColor: palette.pillBg,
                  color: palette.pillText,
                  border: `1px solid ${palette.pillBorder}`,
                }}
                aria-label="Close viewers overlay"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Story Mini Summary Card */}
            <div
              className="mx-5 my-3 p-3 rounded-2xl flex items-center gap-3"
              style={{
                backgroundColor: palette.pillBg,
                border: `1px solid ${palette.pillBorder}`,
              }}
            >
              {storyMediaUrl && (
                <div
                  className="w-12 h-14 rounded-xl overflow-hidden bg-black shrink-0"
                  style={{ border: `1px solid ${palette.surfaceBorder}` }}
                >
                  <img
                    src={storyMediaUrl}
                    alt="Story preview"
                    className="w-full h-full object-cover"
                  />
                </div>
              )}
              <div className="min-w-0 flex-1">
                <div className="text-xs font-semibold truncate">
                  {storyCaption || "Story Moment"}
                </div>
                <div className="flex items-center gap-2 mt-1">
                  <div className="flex items-center gap-1 text-[11px] font-bold" style={{ color: palette.accentHex }}>
                    <Eye className="w-3.5 h-3.5" />
                    <span>{realCount} Views</span>
                  </div>
                  {totalReactionsCount > 0 && (
                    <div className="flex items-center gap-1 text-[11px] text-pink-500 font-bold">
                      <Sparkles className="w-3.5 h-3.5" />
                      <span>{totalReactionsCount} Reactions</span>
                    </div>
                  )}
                </div>
              </div>

              {/* Reaction Badges Stack */}
              {totalReactionsCount > 0 && (
                <div
                  className="flex items-center gap-1 shrink-0 px-2.5 py-1 rounded-full"
                  style={{
                    backgroundColor: palette.surfaceBg,
                    border: `1px solid ${palette.surfaceBorder}`,
                  }}
                >
                  {Object.entries(viewsData.reactions || {}).map(([emoji, count]) => (
                    <span key={emoji} className="text-xs flex items-center gap-0.5">
                      <span>{emoji}</span>
                      <span className="text-[10px] font-bold" style={{ color: palette.surfaceMutedText }}>
                        {count}
                      </span>
                    </span>
                  ))}
                </div>
              )}
            </div>

            {/* Filter Tabs & Search */}
            <div className="px-5 space-y-2.5 mb-2">
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setActiveTab("all")}
                  className="flex-1 py-2 px-3 rounded-xl text-xs font-bold transition flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap"
                  style={
                    activeTab === "all"
                      ? palette.ctaStyle
                      : {
                          backgroundColor: palette.pillBg,
                          color: palette.surfaceMutedText,
                          border: `1px solid ${palette.pillBorder}`,
                        }
                  }
                >
                  <Eye className="w-3.5 h-3.5" />
                  <span>All Viewers ({realCount})</span>
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab("reactions")}
                  className="flex-1 py-2 px-3 rounded-xl text-xs font-bold transition flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap"
                  style={
                    activeTab === "reactions"
                      ? palette.ctaStyle
                      : {
                          backgroundColor: palette.pillBg,
                          color: palette.surfaceMutedText,
                          border: `1px solid ${palette.pillBorder}`,
                        }
                  }
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>Reactions ({totalReactionsCount})</span>
                </button>
              </div>

              <div className="relative">
                <Search
                  className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2"
                  style={{ color: palette.surfaceMutedText }}
                />
                <input
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Search viewers by name or @handle…"
                  className="w-full rounded-xl pl-9 pr-8 py-2.5 text-xs focus:outline-none transition"
                  style={{
                    backgroundColor: palette.pillBg,
                    color: palette.surfaceText,
                    border: `1px solid ${palette.pillBorder}`,
                  }}
                />
                {query && (
                  <button
                    type="button"
                    onClick={() => setQuery("")}
                    className="absolute right-3 top-1/2 -translate-y-1/2 cursor-pointer"
                    style={{ color: palette.surfaceMutedText }}
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </div>

            {/* Viewers List */}
            <div
              className="flex-1 overflow-y-auto px-5 py-2 pb-6 divide-y"
              style={{ borderColor: palette.surfaceBorder }}
            >
              {filteredViewers.length === 0 ? (
                <div className="py-12 text-center text-xs px-6" style={{ color: palette.surfaceMutedText }}>
                  {query ? (
                    `No viewers matching "${query}"`
                  ) : activeTab === "reactions" ? (
                    "No reactions on this story yet."
                  ) : (
                    <div className="space-y-2">
                      <div
                        className="w-10 h-10 rounded-full flex items-center justify-center mx-auto"
                        style={{
                          backgroundColor: palette.pillBg,
                          border: `1px solid ${palette.pillBorder}`,
                        }}
                      >
                        <Radio className="w-5 h-5" style={{ color: palette.accentHex }} />
                      </div>
                      <p className="font-medium" style={{ color: palette.surfaceText }}>No views yet</p>
                      <p className="text-[11px] max-w-xs mx-auto" style={{ color: palette.surfaceMutedText }}>
                        When people watch your story, their views will appear here.
                      </p>
                    </div>
                  )}
                </div>
              ) : (
                filteredViewers.map((viewer) => {
                  const timeLabel = formatRealtimeViewedAt(viewer.viewed_at);
                  const isJustNow = timeLabel === "Just now";

                  return (
                    <div
                      key={viewer.id}
                      className="py-2.5 flex items-center justify-between gap-3 group -mx-2 px-2 rounded-xl transition"
                    >
                      <Link
                        to={`/u/${viewer.handle}`}
                        onClick={onClose}
                        className="flex items-center gap-3 min-w-0 flex-1"
                      >
                        <div className="relative shrink-0">
                          <Avatar
                            url={viewer.avatar_url}
                            name={viewer.display_name}
                            size={40}
                          />
                          {viewer.reaction && (
                            <span
                              className="absolute -bottom-1 -right-1 w-5 h-5 rounded-full flex items-center justify-center text-xs shadow-md"
                              style={{
                                backgroundColor: palette.surfaceBg,
                                border: `1px solid ${palette.surfaceBorder}`,
                              }}
                            >
                              {viewer.reaction}
                            </span>
                          )}
                        </div>

                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5">
                            <span className="font-semibold text-xs truncate">
                              {viewer.display_name}
                            </span>
                          </div>
                          <div
                            className="text-[11px] truncate flex items-center gap-1.5"
                            style={{ color: palette.surfaceMutedText }}
                          >
                            <span>@{viewer.handle}</span>
                            <span>·</span>
                            <span
                              className={isJustNow ? "font-bold flex items-center gap-1" : ""}
                              style={isJustNow ? { color: palette.accentHex } : undefined}
                            >
                              {isJustNow && (
                                <span
                                  className="w-1.5 h-1.5 rounded-full animate-pulse"
                                  style={{ backgroundColor: palette.accentHex }}
                                />
                              )}
                              {timeLabel}
                            </span>
                          </div>
                        </div>
                      </Link>
                    </div>
                  );
                })
              )}
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );

  return typeof document !== "undefined" ? createPortal(content, document.body) : content;
}
