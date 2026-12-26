import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion } from "framer-motion";
import {
  GitBranch,
  X,
  ExternalLink,
  Loader2,
  Database,
  FileCode2,
  Globe,
  Fingerprint,
  Hash,
  AtSign,
  Clock,
  Search,
  Copy,
  Check,
  Image as ImageIcon,
  Film,
  Mic,
  Bookmark,
  BookmarkCheck,
  Camera,
  MapPin,
  Download,
  ShieldCheck,
  Sparkles,
  ScanSearch,
} from "lucide-react";
import { extractFileExtension, isInternalMediaHost, loadFyopCache } from "@/lib/fyop/fyopEngine";
import { extractMediaExif, formatBytes, type ExtractedExif } from "@/lib/fyop/exifExtractor";
import {
  detectMediaKind,
  inspectMediaSource,
  type MediaOriginClues,
  type MediaSourceForensics,
} from "@/lib/fyop/mediaSourceInspector";
import { addFyopWatchItem, isPostInWatchlist } from "@/lib/fyop/watchlists";
import { saveFactCheckResult } from "@/lib/fyop/factCheckCache";
import { apiUrl } from "@/lib/apiBase";
import { toast } from "sonner";

interface IntelSource {
  url: string;
  title?: string;
  platform: string;
  host?: string;
  source?: string;
  snippet?: string;
  publishedAt?: string | null;
}

interface ActionLink {
  label: string;
  url: string;
  platform?: string;
}

interface MediaProbePayload {
  url: string | null;
  host: string | null;
  filename: string | null;
  isInternalHost?: boolean;
  status: number;
  mimeType: string | null;
  byteSize: number | null;
  lastModified: string | null;
  etag: string | null;
  serverHeader: string | null;
  sha256: string | null;
  container: string | null;
  encoderMarkers: string[];
  originClues?: MediaOriginClues;
  kind: "image" | "video" | "audio" | "unknown";
  error?: string;
}

function safeExternalUrl(raw: string): string | null {
  try {
    const u = new URL(raw);
    return u.protocol === "https:" || u.protocol === "http:" ? u.toString() : null;
  } catch {
    return null;
  }
}

export interface PostIntelTarget {
  postId: string;
  content: string;
  authorId?: string;
  authorName?: string;
  authorHandle?: string;
  mediaUrl?: string | null;
  mediaType?: string | null;
  createdAt?: string;
}

interface PostIntelTreeModalProps {
  open: boolean;
  onClose: () => void;
  target: PostIntelTarget;
}

type TreeBranchKey = "media" | "web" | "graph" | "core";
type SightingTab = "all" | "social" | "archive" | "news";

const INTEL_CACHE_PREFIX = "flick:post_intel_v3:";
const INTEL_CACHE_TTL_MS = 10 * 60 * 1000;

interface CachedIntelPayload {
  savedAt: number;
  searchMode: "media" | "caption";
  mediaProbe: MediaProbePayload | null;
  sources: IntelSource[];
  reverseImageLinks: ActionLink[];
  platformSearchLinks: ActionLink[];
  earliestObserved: { title: string; url: string; host: string; at: string } | null;
  checkedAt: string | null;
  extractedQuery?: string;
}

function readIntelCache(postId: string, mode: "media" | "caption"): CachedIntelPayload | null {
  try {
    const raw = localStorage.getItem(`${INTEL_CACHE_PREFIX}${mode}:${postId}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CachedIntelPayload;
    if (!parsed || typeof parsed.savedAt !== "number") return null;
    return parsed;
  } catch {
    return null;
  }
}

function writeIntelCache(postId: string, mode: "media" | "caption", payload: Omit<CachedIntelPayload, "savedAt">) {
  try {
    localStorage.setItem(
      `${INTEL_CACHE_PREFIX}${mode}:${postId}`,
      JSON.stringify({ ...payload, savedAt: Date.now() }),
    );
  } catch {}
}

const SOCIAL_PLATFORMS = new Set([
  "instagram",
  "facebook",
  "x",
  "tiktok",
  "reddit",
  "pinterest",
  "youtube",
  "linkedin",
]);

const PLATFORM_LABELS: Record<string, { label: string; color: string }> = {
  instagram: { label: "Instagram", color: "text-pink-400 border-pink-500/30 bg-pink-500/10" },
  facebook: { label: "Facebook", color: "text-blue-400 border-blue-500/30 bg-blue-500/10" },
  x: { label: "X / Twitter", color: "text-sky-400 border-sky-500/30 bg-sky-500/10" },
  tiktok: { label: "TikTok", color: "text-cyan-300 border-cyan-500/30 bg-cyan-500/10" },
  reddit: { label: "Reddit", color: "text-orange-400 border-orange-500/30 bg-orange-500/10" },
  pinterest: { label: "Pinterest", color: "text-rose-400 border-rose-500/30 bg-rose-500/10" },
  youtube: { label: "YouTube", color: "text-red-400 border-red-500/30 bg-red-500/10" },
  linkedin: { label: "LinkedIn", color: "text-indigo-400 border-indigo-500/30 bg-indigo-500/10" },
  archive: { label: "Archive", color: "text-amber-400 border-amber-500/30 bg-amber-500/10" },
  wiki: { label: "Wikipedia", color: "text-slate-300 border-slate-500/30 bg-slate-500/10" },
  news: { label: "News", color: "text-emerald-400 border-emerald-500/30 bg-emerald-500/10" },
  web: { label: "Web", color: "text-snap border-snap/30 bg-snap/10" },
};

function extractUrls(text: string): string[] {
  return Array.from(new Set(text.match(/https?:\/\/[^\s)]+/gi) || []))
    .filter((u) => !isInternalMediaHost(u))
    .slice(0, 8);
}

function extractPublicHost(url?: string | null): string | null {
  if (!url || isInternalMediaHost(url)) return null;
  try {
    const h = new URL(url).hostname.replace(/^www\./, "").toLowerCase();
    return isInternalMediaHost(h) ? null : h;
  } catch {
    return null;
  }
}

function formatDuration(sec: number | null): string | null {
  if (!sec || !Number.isFinite(sec)) return null;
  const s = Math.round(sec);
  const m = Math.floor(s / 60);
  const r = s % 60;
  return m > 0 ? `${m}m ${String(r).padStart(2, "0")}s` : `${r}s`;
}

async function dataUrlToPngBlob(dataUrl: string): Promise<Blob | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      const c = document.createElement("canvas");
      c.width = img.naturalWidth || 640;
      c.height = img.naturalHeight || 360;
      const ctx = c.getContext("2d");
      if (!ctx) return resolve(null);
      ctx.drawImage(img, 0, 0);
      c.toBlob((blob) => resolve(blob), "image/png");
    };
    img.onerror = () => resolve(null);
    img.src = dataUrl;
  });
}

async function imageUrlToPngBlob(url: string): Promise<Blob | null> {
  try {
    const res = await fetch(url, { mode: "cors", credentials: "omit" });
    if (!res.ok) return null;
    const rawBlob = await res.blob();
    if (rawBlob.type === "image/png") return rawBlob;
    const objUrl = URL.createObjectURL(rawBlob);
    try {
      return await dataUrlToPngBlob(objUrl);
    } finally {
      URL.revokeObjectURL(objUrl);
    }
  } catch {
    return null;
  }
}

export function PostIntelTreeModal({ open, onClose, target }: PostIntelTreeModalProps) {
  const mediaKind = useMemo(
    () => detectMediaKind(target.mediaUrl, target.mediaType),
    [target.mediaUrl, target.mediaType],
  );
  const hasMedia = mediaKind !== "none" && Boolean(target.mediaUrl);
  const isInternalMedia = useMemo(() => isInternalMediaHost(target.mediaUrl), [target.mediaUrl]);

  const [selectedBranch, setSelectedBranch] = useState<TreeBranchKey>(hasMedia ? "media" : "web");
  const [sightingTab, setSightingTab] = useState<SightingTab>("all");
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [selectedFrameIdx, setSelectedFrameIdx] = useState(0);
  const [copyingFrame, setCopyingFrame] = useState(false);

  // Client-side actual media forensics (image/mp4/audio bytes, multi-keyframes, mvhd, clues, waveform)
  const [forensics, setForensics] = useState<MediaSourceForensics | null>(null);
  const [forensicsLoading, setForensicsLoading] = useState(false);
  const [exifData, setExifData] = useState<ExtractedExif | null>(null);
  const [exifLoading, setExifLoading] = useState(false);

  // Server-side actual media probe + clue-based cross-platform lookup
  const [webLoading, setWebLoading] = useState(false);
  const [webError, setWebError] = useState<string | null>(null);
  const [mediaProbe, setMediaProbe] = useState<MediaProbePayload | null>(null);
  const [sources, setSources] = useState<IntelSource[]>([]);
  const [reverseImageLinks, setReverseImageLinks] = useState<ActionLink[]>([]);
  const [platformSearchLinks, setPlatformSearchLinks] = useState<ActionLink[]>([]);
  const [extractedQuery, setExtractedQuery] = useState<string>("");
  const [earliestObserved, setEarliestObserved] = useState<{ title: string; url: string; host: string; at: string } | null>(null);
  const [checkedAt, setCheckedAt] = useState<string | null>(null);
  const [showingCached, setShowingCached] = useState(false);

  // Manual watermark / handle / audio clue lookup across TikTok, IG, FB, X, YouTube, Reddit
  const [clueInput, setClueInput] = useState("");
  const [clueLoading, setClueLoading] = useState(false);
  const [clueSources, setClueSources] = useState<IntelSource[] | null>(null);
  const [clueLinks, setClueLinks] = useState<ActionLink[]>([]);
  const [activeClue, setActiveClue] = useState("");

  // Optional caption web search (never runs automatically on media posts)
  const [captionSearchLoading, setCaptionSearchLoading] = useState(false);
  const [captionSources, setCaptionSources] = useState<IntelSource[] | null>(null);

  const [savedToWatchlist, setSavedToWatchlist] = useState(false);

  const fileExt = useMemo(() => extractFileExtension(target.mediaUrl), [target.mediaUrl]);
  const publicMediaHost = useMemo(() => extractPublicHost(target.mediaUrl), [target.mediaUrl]);
  const hashtags = useMemo(
    () => Array.from(new Set((target.content.match(/#([a-zA-Z0-9_]{2,32})/g) || []).map((t) => t.toLowerCase()))),
    [target.content],
  );
  const mentions = useMemo(
    () => Array.from(new Set((target.content.match(/@([a-zA-Z0-9_.]{2,32})/g) || []).map((t) => t.toLowerCase()))),
    [target.content],
  );
  const embeddedUrls = useMemo(() => extractUrls(target.content), [target.content]);

  useEffect(() => {
    if (!open) return;
    setSelectedBranch(hasMedia ? "media" : "web");
    setSightingTab("all");
    setSelectedFrameIdx(0);
    setClueInput("");
    setClueSources(null);
    setClueLinks([]);
    setActiveClue("");
    setCaptionSources(null);
    setSavedToWatchlist(isPostInWatchlist(target.postId));
  }, [open, target.postId, hasMedia]);

  // Real client-side inspection of the actual image / MP4 video / voice note bytes
  useEffect(() => {
    if (!open) return;
    let alive = true;

    if (!hasMedia || !target.mediaUrl) {
      setForensics(null);
      setForensicsLoading(false);
      setExifData(null);
      setExifLoading(false);
      return;
    }

    setForensicsLoading(true);
    setForensics(null);
    void inspectMediaSource(target.mediaUrl, target.mediaType)
      .then((res) => {
        if (!alive) return;
        setForensics(res);
        if (res.keyframes.length > 1) setSelectedFrameIdx(1);
        else setSelectedFrameIdx(0);
      })
      .finally(() => {
        if (alive) setForensicsLoading(false);
      });

    if (mediaKind === "image") {
      setExifLoading(true);
      setExifData(null);
      void extractMediaExif(target.mediaUrl)
        .then((res) => {
          if (alive) setExifData(res);
        })
        .finally(() => {
          if (alive) setExifLoading(false);
        });
    } else {
      setExifData(null);
      setExifLoading(false);
    }

    return () => {
      alive = false;
    };
  }, [open, hasMedia, mediaKind, target.mediaUrl, target.mediaType]);

  // Server-side binary probe + clue-based cross-platform discovery (zero caption / zero Supabase URL search!)
  useEffect(() => {
    if (!open) return;
    let alive = true;
    const mode: "media" | "caption" = hasMedia ? "media" : "caption";
    setWebError(null);

    const cached = target.postId ? readIntelCache(target.postId, mode) : null;
    if (cached) {
      setMediaProbe(cached.mediaProbe);
      setSources(cached.sources);
      setReverseImageLinks(cached.reverseImageLinks);
      setPlatformSearchLinks(cached.platformSearchLinks);
      setExtractedQuery(cached.extractedQuery || "");
      setEarliestObserved(cached.earliestObserved);
      setCheckedAt(cached.checkedAt);
      setShowingCached(true);
      if (Date.now() - cached.savedAt < INTEL_CACHE_TTL_MS) {
        setWebLoading(false);
        return () => {
          alive = false;
        };
      }
      setWebLoading(false);
    } else {
      setShowingCached(false);
      setMediaProbe(null);
      setSources([]);
      setReverseImageLinks([]);
      setPlatformSearchLinks([]);
      setExtractedQuery("");
      setEarliestObserved(null);
      setCheckedAt(null);
      setWebLoading(true);
    }

    fetch(apiUrl("/api/osint/post-sightings"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        searchMode: mode,
        content: hasMedia ? "" : target.content,
        authorHandle: target.authorHandle,
        authorName: target.authorName,
        mediaUrl: target.mediaUrl,
        hashtags: hasMedia ? [] : hashtags,
        mentions: hasMedia ? [] : mentions,
        createdAt: target.createdAt,
      }),
    })
      .then(async (res) => {
        const data = await res.json();
        if (!alive) return;
        if (!res.ok || !data?.ok) {
          if (!cached) setWebError(data?.error || "Could not inspect this media right now.");
          return;
        }
        const sourceList: IntelSource[] = Array.isArray(data.sources) ? data.sources : [];
        const probe: MediaProbePayload | null = data.mediaProbe || null;
        const revLinks: ActionLink[] = Array.isArray(data.reverseImageLinks) ? data.reverseImageLinks : [];
        const searchLinks: ActionLink[] = Array.isArray(data.platformSearchLinks) ? data.platformSearchLinks : [];
        const queryUsed = typeof data.query === "string" ? data.query : "";
        const earliest = data.earliestObserved || null;
        const checked = data.checkedAt || null;

        setMediaProbe(probe);
        setSources(sourceList);
        setReverseImageLinks(revLinks);
        setPlatformSearchLinks(searchLinks);
        setExtractedQuery(queryUsed);
        setEarliestObserved(earliest);
        setCheckedAt(checked);
        setShowingCached(false);

        if (target.postId) {
          writeIntelCache(target.postId, mode, {
            searchMode: mode,
            mediaProbe: probe,
            sources: sourceList,
            reverseImageLinks: revLinks,
            platformSearchLinks: searchLinks,
            earliestObserved: earliest,
            checkedAt: checked,
            extractedQuery: queryUsed,
          });
          saveFactCheckResult({
            postId: target.postId,
            text: hasMedia
              ? `Inspected actual ${mediaKind} file${probe?.container ? ` (${probe.container})` : ""}${sourceList.length ? ` · ${sourceList.length} cross-platform matches` : ""}.`
              : sourceList.length
                ? `Found ${sourceList.length} public web matches.`
                : "No public index matches returned.",
            sourceCount: sourceList.length,
          });
        }
      })
      .catch(() => {
        if (alive && !cached) {
          setWebError("Couldn’t reach the media inspector right now. Client-side checks still work.");
        }
      })
      .finally(() => {
        if (alive) setWebLoading(false);
      });

    return () => {
      alive = false;
    };
  }, [open, hasMedia, mediaKind, target.postId, target.content, target.authorHandle, target.authorName, target.mediaUrl, hashtags, mentions, target.createdAt]);

  const runClueLookup = async (rawClue?: string) => {
    const q = (rawClue ?? clueInput).trim();
    if (q.length < 2) return;
    setActiveClue(q);
    setClueLoading(true);
    try {
      const res = await fetch(apiUrl("/api/osint/post-sightings"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          searchMode: "clue",
          query: q,
        }),
      });
      const data = await res.json();
      if (res.ok && data?.ok) {
        setClueSources(Array.isArray(data.sources) ? data.sources : []);
        setClueLinks(Array.isArray(data.platformSearchLinks) ? data.platformSearchLinks : []);
      } else {
        toast.error("Could not search that clue right now");
      }
    } catch {
      toast.error("Network error searching across platforms");
    } finally {
      setClueLoading(false);
    }
  };

  const runOptionalCaptionSearch = async () => {
    if (!target.content.trim()) return;
    setCaptionSearchLoading(true);
    try {
      const res = await fetch(apiUrl("/api/osint/post-sightings"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          searchMode: "caption",
          content: target.content,
          authorHandle: target.authorHandle,
          hashtags,
          mentions,
        }),
      });
      const data = await res.json();
      if (res.ok && data?.ok) {
        setCaptionSources(Array.isArray(data.sources) ? data.sources : []);
      } else {
        toast.error("Could not search caption right now");
      }
    } catch {
      toast.error("Network error searching caption");
    } finally {
      setCaptionSearchLoading(false);
    }
  };

  // Cross-match with cached Flick corpus (only real public host / file type / author — never leaks Supabase host!)
  const localMatches = useMemo(() => {
    if (!open) return [];
    const cache = loadFyopCache();
    return cache
      .filter((item) => item.postId !== target.postId)
      .filter(
        (item) =>
          (target.authorId && item.authorId === target.authorId) ||
          (publicMediaHost && item.mediaHost === publicMediaHost) ||
          (fileExt && item.fileExt === fileExt),
      )
      .slice(0, 6);
  }, [open, target.postId, target.authorId, publicMediaHost, fileExt]);

  // Unified real media forensics merged from browser + server binary scans
  const effectiveSha256 = forensics?.fileSha256 || mediaProbe?.sha256 || null;
  const effectiveContainer = forensics?.container || mediaProbe?.container || exifData?.format || null;
  const effectiveByteSize = forensics?.byteLength || mediaProbe?.byteSize || exifData?.byteSize || null;
  const effectiveMarkers = useMemo(() => {
    const set = new Set<string>([
      ...(forensics?.encoderMarkers || []),
      ...(mediaProbe?.encoderMarkers || []),
    ]);
    if (exifData?.software) set.add(exifData.software);
    return Array.from(set);
  }, [forensics?.encoderMarkers, mediaProbe?.encoderMarkers, exifData?.software]);

  const mergedClues = useMemo<MediaOriginClues>(() => {
    const a = forensics?.originClues;
    const b = mediaProbe?.originClues;
    return {
      createdAt: a?.createdAt || b?.createdAt || null,
      detectedPlatforms: Array.from(new Set([...(a?.detectedPlatforms || []), ...(b?.detectedPlatforms || [])])),
      embeddedUrls: Array.from(new Set([...(a?.embeddedUrls || []), ...(b?.embeddedUrls || [])])).filter(
        (u) => !isInternalMediaHost(u),
      ),
      videoIds: Array.from(new Set([...(a?.videoIds || []), ...(b?.videoIds || [])])),
      handles: Array.from(new Set([...(a?.handles || []), ...(b?.handles || [])])),
      creatorText: a?.creatorText || b?.creatorText || null,
    };
  }, [forensics?.originClues, mediaProbe?.originClues]);

  const hasOriginClues =
    mergedClues.detectedPlatforms.length > 0 ||
    mergedClues.embeddedUrls.length > 0 ||
    mergedClues.videoIds.length > 0 ||
    mergedClues.handles.length > 0 ||
    Boolean(mergedClues.creatorText);

  const selectedKeyframe = forensics?.keyframes?.[selectedFrameIdx] || forensics?.keyframes?.[0] || null;
  const activeFrameDataUrl = selectedKeyframe?.dataUrl || forensics?.keyframeDataUrl || null;
  const activeVisualDHash = selectedKeyframe?.dHash || forensics?.dHash || null;
  const activeVisualAHash = selectedKeyframe?.aHash || forensics?.aHash || null;

  const copyValue = async (key: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey(null), 1600);
    } catch {}
  };

  const copyActiveMediaToClipboard = async (): Promise<boolean> => {
    if (copyingFrame) return false;
    setCopyingFrame(true);
    try {
      const pngBlob =
        mediaKind === "video" && activeFrameDataUrl
          ? await dataUrlToPngBlob(activeFrameDataUrl)
          : mediaKind === "image" && target.mediaUrl
            ? await imageUrlToPngBlob(target.mediaUrl)
            : null;
      if (!pngBlob) return false;
      const ClipboardItemCtor = (window as unknown as { ClipboardItem?: typeof ClipboardItem }).ClipboardItem;
      if (!ClipboardItemCtor || !navigator.clipboard?.write) return false;
      await navigator.clipboard.write([new ClipboardItemCtor({ "image/png": pngBlob })]);
      return true;
    } catch {
      return false;
    } finally {
      setCopyingFrame(false);
    }
  };

  const openVisualReverseSearch = async (engineName: string, engineHomeUrl: string, externalUploadUrl?: string) => {
    // For genuine external public images (non-Supabase), direct URL upload works automatically.
    if (!isInternalMedia && externalUploadUrl && mediaKind === "image") {
      window.open(safeExternalUrl(externalUploadUrl) || engineHomeUrl, "_blank", "noopener,noreferrer");
      return;
    }

    // For Flick/Supabase uploads and video keyframes, copy the actual pixels to clipboard
    // so zero storage URLs are ever exposed or sent to third-party services!
    const copied = await copyActiveMediaToClipboard();
    if (copied) {
      toast.success(`Copied ${mediaKind === "video" ? "video frame" : "photo"} — press Paste in ${engineName} to find reposts!`);
    } else if (mediaKind === "video" && activeFrameDataUrl) {
      downloadKeyframe();
      toast.info(`Saved frame — upload it to ${engineName} to find where this video was posted.`);
    } else {
      toast.info(`Upload the ${mediaKind === "video" ? "saved frame" : "photo"} inside ${engineName}.`);
    }
    window.open(engineHomeUrl, "_blank", "noopener,noreferrer");
  };

  const downloadKeyframe = () => {
    if (!activeFrameDataUrl) return;
    const a = document.createElement("a");
    a.href = activeFrameDataUrl;
    a.download = `flick-clip-frame-${target.postId.slice(0, 8)}.jpg`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    toast.success("Frame saved — upload it to Google Lens or Yandex to trace this video.");
  };

  const handleSaveDossier = () => {
    const label = hasMedia
      ? `${mediaKind.toUpperCase()} origin · @${target.authorHandle || "flicker"}`
      : `@${target.authorHandle || "flicker"} · ${(target.content || "Text flick").slice(0, 36)}`;
    addFyopWatchItem({
      type: "post",
      label,
      query: (extractedQuery || mergedClues.handles[0] || mergedClues.videoIds[0] || target.postId).slice(0, 120),
      postId: target.postId,
      tags: [...(mergedClues.detectedPlatforms || []), ...(effectiveContainer ? [effectiveContainer.split(" ")[0]] : [])].slice(0, 4),
      lastSummary: effectiveSha256 ? `Fingerprint ${effectiveSha256.slice(0, 12)}…` : "Saved media dossier",
      lastSourceCount: sources.length || undefined,
    });
    setSavedToWatchlist(true);
    toast.success("Saved to your Watchlist");
  };

  const displayedSources = useMemo(() => {
    if (sightingTab === "all") return sources;
    if (sightingTab === "archive") return sources.filter((s) => s.platform === "archive");
    if (sightingTab === "social") return sources.filter((s) => SOCIAL_PLATFORMS.has(s.platform));
    return sources.filter((s) => s.platform === "news" || s.platform === "wiki" || s.platform === "web");
  }, [sources, sightingTab]);

  if (typeof document === "undefined") return null;

  const mediaBranchLabel =
    mediaKind === "video" ? "Video Origin" : mediaKind === "audio" ? "Audio Origin" : mediaKind === "image" ? "Photo Origin" : "No Media";
  const mediaBranchIcon = mediaKind === "video" ? Film : mediaKind === "audio" ? Mic : ImageIcon;

  const branches: Array<{
    key: TreeBranchKey;
    label: string;
    sub: string;
    icon: typeof Database;
    badge: string;
  }> = [
    {
      key: "media",
      label: mediaBranchLabel,
      sub: mergedClues.detectedPlatforms[0]
        ? `From ${mergedClues.detectedPlatforms[0]}`
        : effectiveContainer
          ? effectiveContainer.split(" ").slice(0, 2).join(" ")
          : "Inspect media",
      icon: mediaBranchIcon,
      badge: forensicsLoading || webLoading ? "DIG" : mergedClues.detectedPlatforms[0]?.slice(0, 7).toUpperCase() || (effectiveSha256 ? "HASHED" : "SCAN"),
    },
    {
      key: "web",
      label: hasMedia ? "Cross-Platform" : "On the Web",
      sub: webLoading ? "Searching…" : sources.length > 0 ? `${sources.length} matches` : "TikTok · IG · FB",
      icon: Globe,
      badge: webLoading ? "LIVE" : `${sources.length + (clueSources?.length || 0)}`,
    },
    {
      key: "graph",
      label: "On Flick",
      sub: `${localMatches.length} similar`,
      icon: GitBranch,
      badge: `${localMatches.length}`,
    },
    {
      key: "core",
      label: "Post Record",
      sub: `@${target.authorHandle || "flicker"}`,
      icon: Fingerprint,
      badge: "INFO",
    },
  ];

  const visualEngines =
    mediaKind === "video"
      ? [
          { label: "Google Lens", home: "https://lens.google.com/" },
          { label: "Yandex Images", home: "https://yandex.com/images/" },
          { label: "TinEye", home: "https://tineye.com/" },
          { label: "Bing Visual", home: "https://www.bing.com/visualsearch" },
        ]
      : [
          {
            label: "Google Lens",
            home: "https://lens.google.com/",
            ext: reverseImageLinks.find((l) => l.label === "Google Lens")?.url,
          },
          {
            label: "Yandex Images",
            home: "https://yandex.com/images/",
            ext: reverseImageLinks.find((l) => l.label === "Yandex Images")?.url,
          },
          {
            label: "TinEye",
            home: "https://tineye.com/",
            ext: reverseImageLinks.find((l) => l.label === "TinEye")?.url,
          },
          {
            label: "Bing Visual",
            home: "https://www.bing.com/visualsearch",
            ext: reverseImageLinks.find((l) => l.label === "Bing Visual")?.url,
          },
          {
            label: "SauceNAO",
            home: "https://saucenao.com/",
            ext: reverseImageLinks.find((l) => l.label === "SauceNAO")?.url,
          },
        ];

  return createPortal(
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          onClick={onClose}
          className="fixed inset-0 z-[125] bg-black/75 backdrop-blur-md flex items-end sm:items-center justify-center p-0 sm:p-4"
        >
          <motion.div
            initial={{ y: 40, scale: 0.96, opacity: 0 }}
            animate={{ y: 0, scale: 1, opacity: 1 }}
            exit={{ y: 40, scale: 0.96, opacity: 0 }}
            transition={{ type: "spring", damping: 28, stiffness: 310 }}
            onClick={(e) => e.stopPropagation()}
            className="w-full sm:max-w-3xl max-h-[90dvh] bg-card border border-snap/30 rounded-t-3xl sm:rounded-3xl shadow-2xl flex flex-col overflow-hidden"
          >
            {/* Header */}
            <header className="px-5 py-4 border-b border-border flex items-center justify-between gap-3 shrink-0 bg-card/95">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-10 h-10 rounded-xl bg-snap/15 border border-snap/40 text-snap grid place-items-center shrink-0">
                  {mediaKind === "video" ? <Film className="w-5 h-5" /> : mediaKind === "audio" ? <Mic className="w-5 h-5" /> : <ScanSearch className="w-5 h-5" />}
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <h3 className="font-display font-bold text-sm sm:text-base text-foreground truncate">
                      {mediaKind === "video"
                        ? "Where Is This Video From?"
                        : mediaKind === "audio"
                          ? "Voice Note & Audio Origin"
                          : mediaKind === "image"
                            ? "Where Is This Photo From?"
                            : "Where Is This Post From?"}
                    </h3>
                    <span className="hidden sm:inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-snap/15 text-snap text-[10px] font-bold">
                      <Sparkles className="w-2.5 h-2.5" /> Private Scan
                    </span>
                  </div>
                  <p className="text-[11px] text-muted-foreground truncate">
                    {hasMedia
                      ? "Tracing the actual media content & embedded clues across TikTok, IG, FB & the web"
                      : "Checking public web indexes for this text post"}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={handleSaveDossier}
                  title={savedToWatchlist ? "Saved to Watchlist" : "Save to Watchlist"}
                  className={`h-8 px-2.5 rounded-full border text-[11px] font-semibold inline-flex items-center gap-1 transition cursor-pointer ${
                    savedToWatchlist
                      ? "bg-snap/15 border-snap/40 text-snap"
                      : "bg-secondary border-border text-foreground hover:border-snap/40"
                  }`}
                >
                  {savedToWatchlist ? <BookmarkCheck className="w-3.5 h-3.5" /> : <Bookmark className="w-3.5 h-3.5" />}
                  <span className="hidden sm:inline">{savedToWatchlist ? "Saved" : "Watchlist"}</span>
                </button>
                <button
                  type="button"
                  onClick={onClose}
                  aria-label="Close source inspector"
                  className="w-8 h-8 rounded-full bg-secondary hover:bg-accent grid place-items-center text-muted-foreground hover:text-foreground transition cursor-pointer shrink-0"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </header>

            <div className="flex-1 min-h-0 overflow-y-auto p-4 sm:p-5 space-y-5">
              {/* Animated Data Tree */}
              <div className="rounded-2xl border border-border bg-background/80 p-4 overflow-hidden relative">
                <div className="flex flex-col items-center">
                  <motion.div
                    initial={{ scale: 0.85, opacity: 0 }}
                    animate={{ scale: 1, opacity: 1 }}
                    className="relative px-4 py-2 rounded-xl border border-snap/60 bg-snap/15 text-foreground shadow-lg shadow-snap/10 flex items-center gap-2.5 max-w-full"
                  >
                    <span className="w-2 h-2 rounded-full bg-snap animate-pulse shrink-0" />
                    <span className="text-xs font-mono font-bold truncate">
                      {hasMedia
                        ? `${mediaKind.toUpperCase()} · ${effectiveSha256 ? effectiveSha256.slice(0, 10) : target.postId.slice(0, 8)}`
                        : `POST · ${target.postId.slice(0, 8)}`}
                    </span>
                    {effectiveSha256 && (
                      <button
                        type="button"
                        onClick={() => void copyValue("root", effectiveSha256)}
                        title="Copy media fingerprint (SHA-256)"
                        className="p-1 rounded hover:bg-snap/20 text-snap transition cursor-pointer shrink-0"
                      >
                        {copiedKey === "root" ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                      </button>
                    )}
                  </motion.div>

                  <svg viewBox="0 0 600 38" className="w-full h-8 max-w-2xl overflow-visible" fill="none" aria-hidden="true">
                    {[75, 225, 375, 525].map((x, idx) => (
                      <motion.path
                        key={x}
                        d={`M 300 0 C 300 20, ${x} 14, ${x} 38`}
                        stroke="currentColor"
                        className="text-snap/50"
                        strokeWidth="1.75"
                        initial={{ pathLength: 0, opacity: 0 }}
                        animate={{ pathLength: 1, opacity: 1 }}
                        transition={{ duration: 0.4, delay: 0.06 * idx, ease: "easeOut" }}
                      />
                    ))}
                  </svg>

                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 w-full">
                    {branches.map((b, idx) => {
                      const active = selectedBranch === b.key;
                      const Icon = b.icon;
                      return (
                        <motion.button
                          key={b.key}
                          type="button"
                          onClick={() => setSelectedBranch(b.key)}
                          initial={{ y: 12, opacity: 0 }}
                          animate={{ y: 0, opacity: 1 }}
                          transition={{ delay: 0.1 + idx * 0.05, type: "spring", stiffness: 280, damping: 24 }}
                          className={`text-left rounded-xl p-2.5 border transition cursor-pointer ${
                            active
                              ? "border-snap bg-snap/15 shadow-md shadow-snap/10"
                              : "border-border bg-card/80 hover:border-snap/40"
                          }`}
                        >
                          <div className="flex items-center justify-between gap-1 mb-1">
                            <Icon className={`w-3.5 h-3.5 ${active ? "text-snap" : "text-muted-foreground"}`} />
                            <span className="text-[9px] font-mono font-bold px-1.5 py-0.5 rounded bg-secondary text-foreground truncate max-w-[68px]">
                              {b.badge}
                            </span>
                          </div>
                          <div className="text-[11.5px] font-bold text-foreground truncate">{b.label}</div>
                          <div className="text-[10px] text-muted-foreground truncate">{b.sub}</div>
                        </motion.button>
                      );
                    })}
                  </div>
                </div>
              </div>

              {/* Active Branch Details */}
              <AnimatePresence mode="wait">
                <motion.div
                  key={selectedBranch}
                  initial={{ opacity: 0, y: 10 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -8 }}
                  transition={{ duration: 0.2 }}
                  className="space-y-4"
                >
                  {/* ===== BRANCH 1: MEDIA CONTENT & ORIGIN TRACING ===== */}
                  {selectedBranch === "media" && (
                    <div className="rounded-2xl border border-border bg-secondary/20 p-4 space-y-4">
                      {!hasMedia || !target.mediaUrl ? (
                        <div className="text-center py-6 space-y-2">
                          <FileCode2 className="w-8 h-8 text-muted-foreground mx-auto" />
                          <p className="text-sm font-semibold text-foreground">This post has no photo, video, or audio file.</p>
                          <p className="text-xs text-muted-foreground">Switch to “On the Web” to check the text post instead.</p>
                        </div>
                      ) : (
                        <>
                          {/* Visual / Playable Media Preview Card */}
                          <div className="rounded-2xl border border-border bg-card p-3.5 flex flex-col sm:flex-row gap-4 items-start sm:items-center">
                            {mediaKind === "image" && (
                              <div className="w-full sm:w-32 h-44 sm:h-32 rounded-xl overflow-hidden bg-secondary border border-border shrink-0">
                                <img src={target.mediaUrl} alt="" className="w-full h-full object-cover" />
                              </div>
                            )}

                            {mediaKind === "video" && (
                              <div className="w-full sm:w-52 shrink-0 space-y-2">
                                <div className="aspect-video rounded-xl overflow-hidden bg-black border border-border relative">
                                  {activeFrameDataUrl ? (
                                    <img
                                      src={activeFrameDataUrl}
                                      alt="Selected video frame"
                                      className="w-full h-full object-cover"
                                    />
                                  ) : (
                                    <video
                                      src={target.mediaUrl}
                                      muted
                                      playsInline
                                      controls
                                      preload="metadata"
                                      className="w-full h-full object-cover"
                                    />
                                  )}
                                  {selectedKeyframe && (
                                    <span className="absolute bottom-1.5 left-1.5 px-1.5 py-0.5 rounded bg-black/80 text-white text-[9px] font-bold">
                                      {selectedKeyframe.label} · {selectedKeyframe.timeSec}s
                                    </span>
                                  )}
                                </div>
                                {forensics?.keyframes && forensics.keyframes.length > 1 && (
                                  <div className="grid grid-cols-3 gap-1.5">
                                    {forensics.keyframes.map((kf, idx) => (
                                      <button
                                        key={`${kf.label}-${kf.timeSec}`}
                                        type="button"
                                        onClick={() => setSelectedFrameIdx(idx)}
                                        className={`relative aspect-video rounded-lg overflow-hidden border transition cursor-pointer ${
                                          selectedFrameIdx === idx
                                            ? "border-snap ring-1 ring-snap"
                                            : "border-border opacity-75 hover:opacity-100"
                                        }`}
                                      >
                                        <img src={kf.dataUrl} alt={kf.label} className="w-full h-full object-cover" />
                                        <span className="absolute bottom-0 inset-x-0 bg-black/70 text-[8px] font-bold text-white text-center py-0.5">
                                          {kf.label}
                                        </span>
                                      </button>
                                    ))}
                                  </div>
                                )}
                              </div>
                            )}

                            {mediaKind === "audio" && (
                              <div className="w-full sm:w-56 shrink-0 rounded-xl border border-border bg-background/80 p-3 space-y-2.5">
                                <div className="flex items-end gap-0.5 h-10">
                                  {(forensics?.waveformBars?.length
                                    ? forensics.waveformBars
                                    : Array.from({ length: 28 }, (_, i) => 0.25 + ((i * 37) % 60) / 100)
                                  ).map((v, i) => (
                                    <span
                                      key={i}
                                      className="flex-1 rounded-full bg-snap/80"
                                      style={{ height: `${Math.round(v * 100)}%` }}
                                    />
                                  ))}
                                </div>
                                <audio src={target.mediaUrl} controls preload="metadata" className="w-full h-8" />
                              </div>
                            )}

                            <div className="min-w-0 flex-1 space-y-2.5 w-full">
                              <div className="flex items-center gap-2 flex-wrap">
                                <span className="px-2 py-0.5 rounded-full bg-snap/15 border border-snap/30 text-snap text-[10px] font-bold uppercase tracking-wider">
                                  {mediaKind === "audio" ? "Voice Note / Audio" : mediaKind}
                                </span>
                                {effectiveContainer && (
                                  <span className="text-xs font-semibold text-foreground">{effectiveContainer}</span>
                                )}
                                {(forensicsLoading || webLoading) && (
                                  <Loader2 className="w-3.5 h-3.5 animate-spin text-snap" />
                                )}
                              </div>

                              {/* Detected Platform / Origin Clues */}
                              {mergedClues.detectedPlatforms.length > 0 ? (
                                <div className="space-y-1">
                                  <p className="text-[11px] font-semibold text-emerald-400">
                                    Platform signatures found inside this file:
                                  </p>
                                  <div className="flex flex-wrap gap-1.5">
                                    {mergedClues.detectedPlatforms.map((p) => (
                                      <span
                                        key={p}
                                        className="px-2.5 py-0.5 rounded-full bg-emerald-500/15 border border-emerald-500/35 text-emerald-300 text-[11px] font-bold"
                                      >
                                        {p}
                                      </span>
                                    ))}
                                  </div>
                                </div>
                              ) : !forensicsLoading && !webLoading ? (
                                <p className="text-[11.5px] text-muted-foreground leading-snug">
                                  No TikTok, IG, or FB tags survived inside this file — use the visual frame match buttons below to find where it was posted before.
                                </p>
                              ) : (
                                <p className="text-[11.5px] text-muted-foreground">Scanning media bytes for origin tags…</p>
                              )}

                              {effectiveMarkers.length > 0 && (
                                <div className="flex flex-wrap gap-1.5 pt-0.5">
                                  {effectiveMarkers.map((m) => (
                                    <span
                                      key={m}
                                      className="px-2 py-0.5 rounded-md bg-amber-500/15 border border-amber-500/35 text-amber-300 text-[10.5px] font-bold"
                                    >
                                      App: {m}
                                    </span>
                                  ))}
                                </div>
                              )}
                            </div>
                          </div>

                          {/* Embedded Creator / Video ID / External Source Clues */}
                          {hasOriginClues && (
                            <div className="rounded-xl border border-emerald-500/35 bg-emerald-500/10 p-3.5 space-y-2.5">
                              <p className="text-xs font-bold text-emerald-300">
                                Origin clues pulled from inside the {mediaKind} file
                              </p>
                              <div className="flex flex-wrap gap-1.5">
                                {mergedClues.videoIds.map((vid) => (
                                  <button
                                    key={vid}
                                    type="button"
                                    onClick={() => {
                                      setSelectedBranch("web");
                                      setClueInput(vid);
                                      void runClueLookup(vid);
                                    }}
                                    className="px-2.5 py-1 rounded-lg bg-background border border-emerald-500/40 text-xs font-mono text-foreground hover:text-snap cursor-pointer inline-flex items-center gap-1"
                                  >
                                    <span>ID: {vid}</span>
                                    <Search className="w-3 h-3" />
                                  </button>
                                ))}
                                {mergedClues.handles.map((h) => (
                                  <button
                                    key={h}
                                    type="button"
                                    onClick={() => {
                                      setSelectedBranch("web");
                                      setClueInput(h);
                                      void runClueLookup(h);
                                    }}
                                    className="px-2.5 py-1 rounded-lg bg-background border border-emerald-500/40 text-xs font-semibold text-foreground hover:text-snap cursor-pointer inline-flex items-center gap-1"
                                  >
                                    <span>{h}</span>
                                    <Search className="w-3 h-3" />
                                  </button>
                                ))}
                                {mergedClues.creatorText && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setSelectedBranch("web");
                                      setClueInput(mergedClues.creatorText!);
                                      void runClueLookup(mergedClues.creatorText!);
                                    }}
                                    className="px-2.5 py-1 rounded-lg bg-background border border-emerald-500/40 text-xs font-semibold text-foreground hover:text-snap cursor-pointer inline-flex items-center gap-1"
                                  >
                                    <span>Creator: {mergedClues.creatorText}</span>
                                    <Search className="w-3 h-3" />
                                  </button>
                                )}
                              </div>
                              {mergedClues.embeddedUrls.length > 0 && (
                                <div className="space-y-1">
                                  {mergedClues.embeddedUrls.map((u) => {
                                    const href = safeExternalUrl(u);
                                    if (!href) return null;
                                    return (
                                      <a
                                        key={href}
                                        href={href}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        className="text-xs font-mono text-emerald-300 hover:underline flex items-center gap-1 break-all"
                                      >
                                        <ExternalLink className="w-3 h-3 shrink-0" />
                                        <span>{href}</span>
                                      </a>
                                    );
                                  })}
                                </div>
                              )}
                            </div>
                          )}

                          {/* Zero-Leak Visual Reverse Search (copies actual pixels/frame, NEVER exposes Supabase URL) */}
                          {(mediaKind === "image" || mediaKind === "video") && (
                            <div className="rounded-xl border border-snap/35 bg-snap/10 p-3.5 space-y-2.5">
                              <div className="space-y-0.5">
                                <p className="text-xs font-bold text-foreground">
                                  {mediaKind === "video"
                                    ? "Find where this exact video was posted (TikTok, IG, FB, YouTube)"
                                    : "Find where this exact photo was posted before"}
                                </p>
                                <p className="text-[11px] text-muted-foreground">
                                  Tapping any engine copies the actual {mediaKind === "video" ? "selected frame" : "photo"} privately (no Flick links exposed) — just paste inside the page to see earlier reposts and accounts.
                                </p>
                              </div>
                              <div className="flex flex-wrap gap-1.5">
                                {visualEngines.map((eng) => (
                                  <button
                                    key={eng.label}
                                    type="button"
                                    disabled={copyingFrame}
                                    onClick={() => void openVisualReverseSearch(eng.label, eng.home, "ext" in eng ? eng.ext : undefined)}
                                    className="px-3 py-1.5 rounded-xl bg-background hover:bg-snap hover:text-snap-foreground border border-border text-xs font-bold text-foreground inline-flex items-center gap-1.5 transition cursor-pointer disabled:opacity-60"
                                  >
                                    <span>{eng.label}</span>
                                    <ExternalLink className="w-3 h-3" />
                                  </button>
                                ))}
                                {mediaKind === "video" && activeFrameDataUrl && (
                                  <button
                                    type="button"
                                    onClick={downloadKeyframe}
                                    className="px-3 py-1.5 rounded-xl bg-snap text-snap-foreground text-xs font-bold inline-flex items-center gap-1.5 transition cursor-pointer hover:brightness-105"
                                  >
                                    <Download className="w-3 h-3" />
                                    <span>Save Frame</span>
                                  </button>
                                )}
                              </div>
                            </div>
                          )}

                          {/* Technical File Fingerprint Grid (strictly NO internal Supabase host or URL!) */}
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                            <MetaRow
                              label="Media Fingerprint (SHA-256)"
                              value={effectiveSha256 ? `${effectiveSha256.slice(0, 20)}…` : forensicsLoading || webLoading ? "Scanning bytes…" : "Unavailable"}
                              mono
                              copyValue={effectiveSha256 || undefined}
                              copied={copiedKey === "sha"}
                              onCopy={() => effectiveSha256 && void copyValue("sha", effectiveSha256)}
                            />
                            <MetaRow label="Format / Container" value={effectiveContainer || mediaProbe?.mimeType || "Inspecting…"} mono />
                            <MetaRow label="File Size" value={formatBytes(effectiveByteSize)} mono />
                            {mergedClues.createdAt && (
                              <MetaRow
                                label="Original File Created"
                                value={new Date(mergedClues.createdAt).toLocaleString()}
                                mono
                              />
                            )}
                            {publicMediaHost && (
                              <MetaRow label="External Host" value={publicMediaHost} mono />
                            )}
                            {(forensics?.dimensions || exifData?.width) && (
                              <MetaRow
                                label="Resolution"
                                value={forensics?.dimensions || (exifData?.width && exifData?.height ? `${exifData.width}×${exifData.height}px` : "Unknown")}
                                mono
                              />
                            )}
                            {forensics?.durationSec && (
                              <MetaRow label="Duration" value={formatDuration(forensics.durationSec) || "Unknown"} mono />
                            )}
                            {forensics?.sampleRate && (
                              <MetaRow
                                label="Audio Stream"
                                value={`${(forensics.sampleRate / 1000).toFixed(1)} kHz · ${forensics.channels === 2 ? "Stereo" : "Mono"}`}
                                mono
                              />
                            )}
                            {activeVisualDHash && (
                              <MetaRow
                                label="Visual Match Hash (dHash)"
                                value={activeVisualDHash}
                                mono
                                copyValue={activeVisualDHash}
                                copied={copiedKey === "dhash"}
                                onCopy={() => activeVisualDHash && void copyValue("dhash", activeVisualDHash)}
                              />
                            )}
                            {activeVisualAHash && (
                              <MetaRow
                                label="Visual Match Hash (aHash)"
                                value={activeVisualAHash}
                                mono
                                copyValue={activeVisualAHash}
                                copied={copiedKey === "ahash"}
                                onCopy={() => activeVisualAHash && void copyValue("ahash", activeVisualAHash)}
                              />
                            )}
                          </div>

                          {/* Camera / EXIF / GPS (Images only) */}
                          {mediaKind === "image" && (
                            <div className="rounded-xl border border-border bg-background/60 p-3.5 space-y-2.5">
                              <div className="flex items-center justify-between gap-2">
                                <h5 className="text-[11px] font-bold uppercase tracking-wider text-snap flex items-center gap-1.5">
                                  <Camera className="w-3.5 h-3.5" /> Camera, Software &amp; GPS EXIF
                                </h5>
                                {exifLoading && <Loader2 className="w-3.5 h-3.5 animate-spin text-snap" />}
                              </div>
                              {exifData ? (
                                <div className="space-y-2">
                                  <p className="text-[11px] text-muted-foreground">{exifData.message}</p>
                                  {(exifData.cameraMake || exifData.cameraModel || exifData.software || exifData.dateTimeOriginal || exifData.iso) && (
                                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                                      {(exifData.cameraMake || exifData.cameraModel) && (
                                        <MetaRow
                                          label="Camera / Device"
                                          value={[exifData.cameraMake, exifData.cameraModel].filter(Boolean).join(" ")}
                                        />
                                      )}
                                      {exifData.software && <MetaRow label="Software / Editor" value={exifData.software} />}
                                      {exifData.dateTimeOriginal && (
                                        <MetaRow label="Captured At" value={exifData.dateTimeOriginal} mono />
                                      )}
                                      {(exifData.aperture || exifData.exposureTime || exifData.iso || exifData.focalLength) && (
                                        <MetaRow
                                          label="Exposure"
                                          value={[
                                            exifData.aperture,
                                            exifData.exposureTime,
                                            exifData.iso ? `ISO ${exifData.iso}` : null,
                                            exifData.focalLength,
                                          ]
                                            .filter(Boolean)
                                            .join(" · ")}
                                          mono
                                        />
                                      )}
                                    </div>
                                  )}
                                  {exifData.gps && (
                                    <a
                                      href={safeExternalUrl(exifData.gps.mapsUrl) || "#"}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      className="inline-flex items-center gap-2 px-3 py-2 rounded-xl border border-emerald-500/40 bg-emerald-500/10 text-emerald-400 text-xs font-mono hover:bg-emerald-500/15 transition"
                                    >
                                      <MapPin className="w-3.5 h-3.5 shrink-0" />
                                      <span>
                                        GPS {exifData.gps.lat}, {exifData.gps.lng}
                                        {exifData.gps.altitudeM !== null ? ` (${exifData.gps.altitudeM}m)` : ""}
                                      </span>
                                      <ExternalLink className="w-3 h-3 shrink-0" />
                                    </a>
                                  )}
                                </div>
                              ) : !exifLoading ? (
                                <p className="text-xs text-muted-foreground">No embedded EXIF camera data was present in this photo.</p>
                              ) : null}
                            </div>
                          )}

                          {/* Show media link ONLY when genuinely hosted externally (never leak Supabase storage!) */}
                          {!isInternalMedia && publicMediaHost && target.mediaUrl && (
                            <div className="rounded-xl bg-background/70 border border-border p-3 space-y-1.5">
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                                  External Media Source
                                </span>
                                <button
                                  type="button"
                                  onClick={() => void copyValue("url", target.mediaUrl!)}
                                  className="text-[10px] font-bold text-snap hover:underline inline-flex items-center gap-1 cursor-pointer"
                                >
                                  {copiedKey === "url" ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                                  {copiedKey === "url" ? "Copied" : "Copy"}
                                </button>
                              </div>
                              <a
                                href={safeExternalUrl(target.mediaUrl) || "#"}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="text-xs font-mono text-snap break-all hover:underline inline-flex items-center gap-1"
                              >
                                <span>{target.mediaUrl}</span>
                                <ExternalLink className="w-3 h-3 shrink-0" />
                              </a>
                            </div>
                          )}
                        </>
                      )}
                    </div>
                  )}

                  {/* ===== BRANCH 2: CROSS-PLATFORM REPOST & CLUE DIGGING (TikTok, IG, FB, X, YouTube) ===== */}
                  {selectedBranch === "web" && (
                    <div className="rounded-2xl border border-border bg-secondary/20 p-4 space-y-4">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <h4 className="text-xs font-bold uppercase tracking-wider text-snap flex items-center gap-1.5">
                          <ShieldCheck className="w-3.5 h-3.5" />
                          {hasMedia ? "Cross-Platform Origin Hunt" : "Public Web Sightings"}
                        </h4>
                        <div className="flex items-center gap-2">
                          {showingCached && (
                            <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-secondary text-muted-foreground">
                              Cached
                            </span>
                          )}
                          {checkedAt && (
                            <span className="text-[11px] text-muted-foreground">
                              {new Date(checkedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
                            </span>
                          )}
                        </div>
                      </div>

                      {/* Interactive Watermark / Handle / Audio Clue Search */}
                      {hasMedia && (
                        <form
                          onSubmit={(e) => {
                            e.preventDefault();
                            void runClueLookup();
                          }}
                          className="rounded-xl border border-snap/30 bg-card p-3 space-y-2"
                        >
                          <p className="text-xs font-semibold text-foreground">
                            Spot a watermark, @username, or sound inside the {mediaKind}?
                          </p>
                          <div className="flex gap-2">
                            <input
                              type="text"
                              value={clueInput}
                              onChange={(e) => setClueInput(e.target.value)}
                              placeholder="Type @handle, watermark text, or song title…"
                              className="flex-1 min-w-0 h-9 px-3 rounded-lg bg-background border border-border text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:border-snap"
                            />
                            <button
                              type="submit"
                              disabled={clueLoading || clueInput.trim().length < 2}
                              className="h-9 px-3.5 rounded-lg bg-snap text-snap-foreground text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 shrink-0"
                            >
                              {clueLoading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Search className="w-3.5 h-3.5" />}
                              <span>Dig</span>
                            </button>
                          </div>
                          {clueLinks.length > 0 && (
                            <div className="flex flex-wrap gap-1.5 pt-1">
                              {clueLinks.map((lnk) => {
                                const href = safeExternalUrl(lnk.url);
                                if (!href) return null;
                                return (
                                  <a
                                    key={lnk.label}
                                    href={href}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="px-2.5 py-1 rounded-lg bg-secondary border border-border text-[11px] font-semibold text-foreground hover:text-snap inline-flex items-center gap-1"
                                  >
                                    <span>{lnk.label}</span>
                                    <ExternalLink className="w-3 h-3" />
                                  </a>
                                );
                              })}
                            </div>
                          )}
                        </form>
                      )}

                      {/* Clue Search Results */}
                      {clueSources && (
                        <div className="space-y-2">
                          <p className="text-[11px] font-bold text-foreground">
                            Matches for “{activeClue}” ({clueSources.length})
                          </p>
                          {clueSources.length > 0 ? (
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                              {clueSources.map((src) => {
                                const href = safeExternalUrl(src.url);
                                if (!href) return null;
                                const meta = PLATFORM_LABELS[src.platform] || PLATFORM_LABELS.web;
                                return (
                                  <a
                                    key={href}
                                    href={href}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="rounded-2xl border border-border bg-card hover:border-snap/50 p-3 flex items-start justify-between gap-2.5 transition"
                                  >
                                    <div className="min-w-0 space-y-1.5">
                                      <div className="flex items-center gap-1.5 flex-wrap">
                                        <span className={`inline-block text-[10px] font-bold px-2 py-0.5 rounded-lg border ${meta.color}`}>
                                          {meta.label}
                                        </span>
                                        {src.publishedAt && (
                                          <span className="text-[11px] text-muted-foreground">
                                            {new Date(src.publishedAt).toLocaleDateString()}
                                          </span>
                                        )}
                                      </div>
                                      <p className="text-[13px] font-semibold text-foreground line-clamp-2 leading-snug">
                                        {src.title || src.host || href}
                                      </p>
                                      {src.host && <p className="text-[11px] text-muted-foreground truncate">{src.host}</p>}
                                    </div>
                                    <ExternalLink className="w-4 h-4 text-muted-foreground shrink-0 mt-0.5" />
                                  </a>
                                );
                              })}
                            </div>
                          ) : (
                            <p className="text-xs text-muted-foreground">
                              No direct hits returned — use the TikTok, Instagram, Facebook, or YouTube buttons above to browse directly.
                            </p>
                          )}
                        </div>
                      )}

                      {earliestObserved && (
                        <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
                          <strong>Earliest match found:</strong>{" "}
                          {new Date(earliestObserved.at).toLocaleDateString()} on {earliestObserved.host}.
                        </div>
                      )}

                      {sources.length > 0 && (
                        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
                          {(
                            [
                              { id: "all", label: "All" },
                              { id: "social", label: "Social" },
                              { id: "archive", label: "Archive" },
                              { id: "news", label: "News & Web" },
                            ] as const
                          ).map((tab) => (
                            <button
                              key={tab.id}
                              type="button"
                              onClick={() => setSightingTab(tab.id)}
                              className={`px-3 py-1.5 rounded-xl text-xs font-bold border transition cursor-pointer ${
                                sightingTab === tab.id
                                  ? "bg-snap text-snap-foreground border-snap"
                                  : "bg-card text-muted-foreground border-border hover:text-foreground"
                              }`}
                            >
                              {tab.label}
                            </button>
                          ))}
                        </div>
                      )}

                      {webLoading && (
                        <div className="py-6 text-center space-y-2">
                          <Loader2 className="w-6 h-6 animate-spin text-snap mx-auto" />
                          <p className="text-xs text-muted-foreground inline-flex items-center gap-1.5">
                            <Search className="w-3.5 h-3.5" />
                            Checking embedded media clues across TikTok, IG, FB &amp; public indexes…
                          </p>
                        </div>
                      )}

                      {!webLoading && webError && (
                        <div className="rounded-xl border border-border bg-secondary/50 p-3 text-xs text-muted-foreground">
                          {webError}
                        </div>
                      )}

                      {!webLoading && displayedSources.length > 0 ? (
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                          {displayedSources.map((src) => {
                            const href = safeExternalUrl(src.url);
                            if (!href) return null;
                            const meta = PLATFORM_LABELS[src.platform] || PLATFORM_LABELS.web;
                            return (
                              <a
                                key={href}
                                href={href}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="rounded-2xl border border-border bg-card hover:border-snap/50 p-3 flex items-start justify-between gap-2.5 transition"
                              >
                                <div className="min-w-0 space-y-1.5">
                                  <div className="flex items-center gap-1.5 flex-wrap">
                                    <span className={`inline-block text-[10px] font-bold px-2 py-0.5 rounded-lg border ${meta.color}`}>
                                      {meta.label}
                                    </span>
                                    {src.publishedAt && (
                                      <span className="text-[11px] text-muted-foreground">
                                        {new Date(src.publishedAt).toLocaleDateString()}
                                      </span>
                                    )}
                                  </div>
                                  <p className="text-[13px] font-semibold text-foreground line-clamp-2 leading-snug">
                                    {src.title || src.host || href}
                                  </p>
                                  {src.host && <p className="text-[11px] text-muted-foreground truncate">{src.host}</p>}
                                </div>
                                <ExternalLink className="w-4 h-4 text-muted-foreground shrink-0 mt-0.5" />
                              </a>
                            );
                          })}
                        </div>
                      ) : !webLoading && !webError && hasMedia && !clueSources ? (
                        <div className="rounded-xl border border-dashed border-border bg-card/60 p-4 text-xs text-muted-foreground space-y-2">
                          <p>
                            {extractedQuery
                              ? `Checked public indexes for embedded file clue “${extractedQuery}” with no public repost hits yet.`
                              : "This file didn’t contain an embedded TikTok/IG/FB creator ID or original link (most apps strip metadata on upload)."}
                          </p>
                          <p>
                            To find the original poster, either <strong>enter a watermark/@handle above</strong> or jump back to <strong>{mediaBranchLabel}</strong> to match a visual frame on Google Lens or Yandex.
                          </p>
                        </div>
                      ) : !webLoading && !webError && !hasMedia ? (
                        <p className="text-xs text-muted-foreground">No automatic matches found in public indexes yet.</p>
                      ) : null}

                      {platformSearchLinks.length > 0 && (
                        <div className="pt-2 border-t border-border space-y-2">
                          <p className="text-[11px] font-bold text-foreground">
                            {extractedQuery ? `Search “${extractedQuery}” on:` : "Check on:"}
                          </p>
                          <div className="flex flex-wrap gap-1.5">
                            {platformSearchLinks.map((item) => {
                              const href = safeExternalUrl(item.url);
                              if (!href) return null;
                              return (
                                <a
                                  key={item.label}
                                  href={href}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="px-2.5 py-1.5 rounded-lg bg-secondary hover:bg-accent border border-border text-[11px] font-semibold text-foreground hover:text-snap inline-flex items-center gap-1 transition"
                                >
                                  <span>{item.label}</span>
                                  <ExternalLink className="w-3 h-3" />
                                </a>
                              );
                            })}
                          </div>
                        </div>
                      )}

                      {/* Optional explicit button to search caption words only if user asks */}
                      {hasMedia && target.content.trim().length >= 4 && (
                        <div className="pt-3 border-t border-border space-y-2.5">
                          <div className="flex items-center justify-between gap-2 flex-wrap">
                            <span className="text-[11px] text-muted-foreground">
                              Want to search the caption text separately?
                            </span>
                            <button
                              type="button"
                              disabled={captionSearchLoading}
                              onClick={() => void runOptionalCaptionSearch()}
                              className="px-3 py-1.5 rounded-lg bg-secondary hover:bg-accent border border-border text-[11px] font-semibold text-foreground inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                            >
                              {captionSearchLoading ? <Loader2 className="w-3 h-3 animate-spin" /> : <Search className="w-3 h-3" />}
                              <span>Search caption words</span>
                            </button>
                          </div>
                          {captionSources && (
                            captionSources.length > 0 ? (
                              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                                {captionSources.slice(0, 6).map((src) => {
                                  const href = safeExternalUrl(src.url);
                                  if (!href) return null;
                                  return (
                                    <a
                                      key={href}
                                      href={href}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      className="rounded-xl border border-border bg-card p-2.5 text-xs hover:border-snap/50 flex items-center justify-between gap-2"
                                    >
                                      <span className="truncate font-medium text-foreground">{src.title || src.host}</span>
                                      <ExternalLink className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
                                    </a>
                                  );
                                })}
                              </div>
                            ) : (
                              <p className="text-[11px] text-muted-foreground">No caption matches found.</p>
                            )
                          )}
                        </div>
                      )}
                    </div>
                  )}

                  {/* ===== BRANCH 3: RELATED MEDIA ON FLICK ===== */}
                  {selectedBranch === "graph" && (
                    <div className="rounded-2xl border border-border bg-secondary/20 p-4 space-y-4">
                      <h4 className="text-xs font-bold uppercase tracking-wider text-snap flex items-center gap-1.5">
                        <GitBranch className="w-3.5 h-3.5" /> Related Posts on Flick
                      </h4>

                      <div className="flex flex-wrap gap-1.5">
                        {hashtags.map((h) => (
                          <span key={h} className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-snap/15 text-snap text-[11px] font-mono">
                            <Hash className="w-3 h-3" /> {h.slice(1)}
                          </span>
                        ))}
                        {mentions.map((m) => (
                          <span key={m} className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-sky-500/15 text-sky-400 text-[11px] font-mono">
                            <AtSign className="w-3 h-3" /> {m.slice(1)}
                          </span>
                        ))}
                        {embeddedUrls.map((u) => (
                          <a
                            key={u}
                            href={safeExternalUrl(u) || "#"}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-secondary border border-border text-[11px] font-mono text-foreground hover:text-snap"
                          >
                            <ExternalLink className="w-3 h-3" /> {extractPublicHost(u) || "Link"}
                          </a>
                        ))}
                      </div>

                      <div className="space-y-2 pt-2 border-t border-border">
                        <div className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
                          <Clock className="w-3 h-3" /> Matching Posts in Local Cache ({localMatches.length})
                        </div>
                        {localMatches.length === 0 ? (
                          <p className="text-xs text-muted-foreground">No matching media records in your current Flick cache yet.</p>
                        ) : (
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                            {localMatches.map((m) => (
                              <div key={m.postId} className="rounded-xl border border-border bg-card p-2.5 text-xs space-y-1">
                                <div className="flex items-center justify-between gap-2">
                                  <span className="font-semibold text-foreground truncate">@{m.authorHandle}</span>
                                  {m.fileExt && (
                                    <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-secondary text-snap">
                                      .{m.fileExt}
                                    </span>
                                  )}
                                </div>
                                <p className="text-[11px] text-muted-foreground truncate">
                                  {m.mediaHost && !isInternalMediaHost(m.mediaHost) ? m.mediaHost : m.content || "Media flick"}
                                </p>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>
                  )}

                  {/* ===== BRANCH 4: CORE POST RECORD ===== */}
                  {selectedBranch === "core" && (
                    <div className="rounded-2xl border border-border bg-secondary/20 p-4 space-y-3">
                      <h4 className="text-xs font-bold uppercase tracking-wider text-snap flex items-center gap-1.5">
                        <Database className="w-3.5 h-3.5" /> Core Post Record
                      </h4>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                        <MetaRow label="Post ID" value={target.postId} mono />
                        <MetaRow label="Media Type" value={mediaKind === "none" ? "text" : mediaKind} mono />
                        <MetaRow label="Author" value={`${target.authorName || "Unknown"} (@${target.authorHandle || "user"})`} />
                        <MetaRow
                          label="Posted At"
                          value={target.createdAt ? new Date(target.createdAt).toLocaleString() : "Unknown"}
                        />
                      </div>
                      {target.content && (
                        <div className="rounded-xl bg-background/70 border border-border p-3 text-xs text-foreground/90 whitespace-pre-line">
                          {target.content}
                        </div>
                      )}
                    </div>
                  )}
                </motion.div>
              </AnimatePresence>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body,
  );
}

function MetaRow({
  label,
  value,
  mono,
  copyValue,
  copied,
  onCopy,
}: {
  label: string;
  value: string;
  mono?: boolean;
  copyValue?: string;
  copied?: boolean;
  onCopy?: () => void;
}) {
  return (
    <div className="rounded-xl bg-background/70 border border-border px-3 py-2 min-w-0 flex items-center justify-between gap-2">
      <div className="min-w-0">
        <div className="text-[10px] uppercase tracking-wider text-muted-foreground">{label}</div>
        <div className={`text-foreground font-medium truncate mt-0.5 ${mono ? "font-mono text-[11px]" : ""}`}>
          {value}
        </div>
      </div>
      {copyValue && onCopy && (
        <button
          type="button"
          onClick={onCopy}
          aria-label={`Copy ${label}`}
          className="p-1.5 rounded-lg hover:bg-secondary text-muted-foreground hover:text-snap shrink-0 cursor-pointer"
        >
          {copied ? <Check className="w-3.5 h-3.5 text-snap" /> : <Copy className="w-3.5 h-3.5" />}
        </button>
      )}
    </div>
  );
}
