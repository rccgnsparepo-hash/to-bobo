import { useState, useEffect, useRef, useMemo } from "react";
import { createPortal } from "react-dom";
import { useNavigate } from "react-router-dom";
import {
  Upload,
  X,
  Video,
  RefreshCw,
  RotateCw,
  Bookmark,
  Trash2,
  Music2,
  Crop,
  Sticker,
  Pencil,
  Smile,
  AtSign,
  Send,
  Check,
  Search,
  Play,
  Pause,
  Undo2,
  Eraser,
  Plus,
  Loader2,
  CheckCircle2,
  ChevronRight,
  Eye,
  EyeOff,
  Sparkles,
  RotateCcw,
} from "lucide-react";
import { motion, AnimatePresence } from "framer-motion";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth";
import { toast } from "sonner";
import { notify } from "@/lib/notify";
import { UploadProgress, type UploadStage } from "@/components/UploadProgress";
import { Avatar } from "@/components/Avatar";
import { triggerLightHaptic, triggerSuccessHaptic } from "@/lib/haptics";
import {
  saveStoryDraft,
  loadStoryDraft,
  clearStoryDraft,
  type StoryDraftMetadata,
} from "@/lib/storyDraft";
import {
  encodeStoryCaption,
  extractMentionHandles,
  canUserViewStory,
  loadStoryPrivacyPrefs,
  saveStoryPrivacyPrefs,
  type StoryAudienceMode,
  type StoryMusicAttachment,
} from "@/lib/storyMeta";
import {
  getStoryGradeCssFilter,
  useStoryThemePalette,
  type StoryColorGradeId,
  type StoryThemePalette,
} from "@/lib/storyTheme";
import {
  fetchTrendingTracks,
  searchAudiusCatalog,
  buildAudiusStreamUrl,
} from "@/lib/music/audiusClient";
import type { MusicTrack } from "@/lib/music/types";

const MAX_RECORD_SECONDS = 30;
const MIN_CROP_SIZE = 0.16;

const STORY_STICKERS = [
  "🔥", "❤️", "😂", "😍", "✨", "💯", "👑", "🎵",
  "⚡", "🥳", "🫶", "📸", "🌴", "🦋", "💥", "🙌",
  "🎧", "💎", "🚀", "🌙", "☕", "🪩", "🥹", "😎",
] as const;

const CAPTION_EMOJIS = [
  "😂", "❤️", "🔥", "😍", "✨", "💯", "🙏", "😎", "🥳", "🫶", "🎶", "👀",
] as const;

type CropPreset = "free" | "full" | "9:16" | "4:5" | "1:1";

type CropBox = {
  x: number;
  y: number;
  w: number;
  h: number;
};

type CropDragHandle = "move" | "nw" | "n" | "ne" | "e" | "se" | "s" | "sw" | "w";

type Stroke = {
  color: string;
  width: number;
  points: Array<{ x: number; y: number }>;
};

type TextOverlay = {
  id: string;
  text: string;
  color: string;
  bgMode: "none" | "pill" | "solid";
  x: number;
  y: number;
};

type StickerOverlay = {
  id: string;
  emoji: string;
  x: number;
  y: number;
};

type ImageEditState = {
  rotation: 0 | 90 | 180 | 270;
  cropBox: CropBox;
  cropPreset: CropPreset;
  colorGrade: StoryColorGradeId;
  strokes: Stroke[];
  texts: TextOverlay[];
  stickers: StickerOverlay[];
};

type SimpleProfile = {
  id: string;
  handle: string;
  display_name: string;
  avatar_url: string | null;
};

const DEFAULT_CROP_BOX: CropBox = { x: 0, y: 0, w: 1, h: 1 };

const EMPTY_EDIT: ImageEditState = {
  rotation: 0,
  cropBox: DEFAULT_CROP_BOX,
  cropPreset: "free",
  colorGrade: "none",
  strokes: [],
  texts: [],
  stickers: [],
};

function isFullCrop(cb: CropBox): boolean {
  return cb.x < 0.005 && cb.y < 0.005 && cb.w > 0.99 && cb.h > 0.99;
}

function clampCropBox(box: CropBox): CropBox {
  const w = Math.max(MIN_CROP_SIZE, Math.min(1, box.w));
  const h = Math.max(MIN_CROP_SIZE, Math.min(1, box.h));
  const x = Math.max(0, Math.min(1 - w, box.x));
  const y = Math.max(0, Math.min(1 - h, box.y));
  return { x, y, w, h };
}

function computePresetCropBox(preset: CropPreset, imgAspect: number): CropBox {
  if (preset === "full" || preset === "free") {
    return { x: 0, y: 0, w: 1, h: 1 };
  }
  const targetRatio = preset === "9:16" ? 9 / 16 : preset === "4:5" ? 4 / 5 : 1;
  // In normalized image coordinates [0..1] x [0..1], visual ratio = (w * imgAspect) / h
  // For max centered box with visual ratio = targetRatio:
  if (imgAspect > targetRatio) {
    const w = targetRatio / imgAspect;
    return clampCropBox({ x: (1 - w) / 2, y: 0, w, h: 1 });
  } else {
    const h = imgAspect / targetRatio;
    return clampCropBox({ x: 0, y: (1 - h) / 2, w: 1, h });
  }
}

function formatDuration(seconds: number): string {
  const s = Math.floor(seconds);
  const mins = Math.floor(s / 60);
  const secs = s % 60;
  return `${mins.toString().padStart(2, "0")}:${secs.toString().padStart(2, "0")}`;
}

function isVideoFile(file: File): boolean {
  return (
    file.type.startsWith("video/") ||
    file.name.toLowerCase().endsWith(".mp4") ||
    file.name.toLowerCase().endsWith(".webm") ||
    file.name.toLowerCase().endsWith(".mov")
  );
}

function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = (err) => reject(err);
    img.src = src;
  });
}

async function bakeEditedImageFile(
  file: File,
  edit: ImageEditState | undefined,
  palette: StoryThemePalette
): Promise<File> {
  if (!edit || isVideoFile(file)) return file;
  const cb = edit.cropBox || DEFAULT_CROP_BOX;
  const hasEdits =
    edit.rotation !== 0 ||
    !isFullCrop(cb) ||
    edit.colorGrade !== "none" ||
    edit.strokes.length > 0 ||
    edit.texts.length > 0 ||
    edit.stickers.length > 0;
  if (!hasEdits) return file;

  const url = URL.createObjectURL(file);
  try {
    const img = await loadImageElement(url);
    const rotRad = (edit.rotation * Math.PI) / 180;
    const rotatedW = edit.rotation % 180 === 90 ? img.naturalHeight : img.naturalWidth;
    const rotatedH = edit.rotation % 180 === 90 ? img.naturalWidth : img.naturalHeight;

    // Step 1: Rotate raw image onto temp canvas
    const rotCanvas = document.createElement("canvas");
    rotCanvas.width = Math.max(1, rotatedW);
    rotCanvas.height = Math.max(1, rotatedH);
    const rotCtx = rotCanvas.getContext("2d");
    if (!rotCtx) return file;
    rotCtx.translate(rotCanvas.width / 2, rotCanvas.height / 2);
    rotCtx.rotate(rotRad);
    rotCtx.drawImage(img, -img.naturalWidth / 2, -img.naturalHeight / 2);

    // Step 2: Apply exact normalized cropBox
    const sx = Math.max(0, Math.min(rotCanvas.width - 2, cb.x * rotCanvas.width));
    const sy = Math.max(0, Math.min(rotCanvas.height - 2, cb.y * rotCanvas.height));
    const sw = Math.max(2, Math.min(rotCanvas.width - sx, cb.w * rotCanvas.width));
    const sh = Math.max(2, Math.min(rotCanvas.height - sy, cb.h * rotCanvas.height));

    const scale = Math.min(1, 1600 / Math.max(sw, sh));
    const outW = Math.max(2, Math.round(sw * scale));
    const outH = Math.max(2, Math.round(sh * scale));

    const outCanvas = document.createElement("canvas");
    outCanvas.width = outW;
    outCanvas.height = outH;
    const ctx = outCanvas.getContext("2d");
    if (!ctx) return file;

    const cssFilter = getStoryGradeCssFilter(edit.colorGrade, palette);
    ctx.save();
    if (cssFilter && cssFilter !== "none" && "filter" in ctx) {
      ctx.filter = cssFilter;
    }
    ctx.drawImage(rotCanvas, sx, sy, sw, sh, 0, 0, outW, outH);
    ctx.restore();

    // Step 3: Draw freehand strokes
    for (const stroke of edit.strokes) {
      if (stroke.points.length < 2) continue;
      ctx.save();
      ctx.strokeStyle = stroke.color;
      ctx.lineWidth = Math.max(3, (stroke.width / 380) * outW);
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      ctx.beginPath();
      ctx.moveTo(stroke.points[0].x * outW, stroke.points[0].y * outH);
      for (let i = 1; i < stroke.points.length; i++) {
        ctx.lineTo(stroke.points[i].x * outW, stroke.points[i].y * outH);
      }
      ctx.stroke();
      ctx.restore();
    }

    // Step 4: Draw emoji stickers
    const stickerFontSize = Math.max(36, Math.round(Math.min(outW, outH) * 0.11));
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    for (const st of edit.stickers) {
      ctx.save();
      ctx.font = `${stickerFontSize}px "Apple Color Emoji","Segoe UI Emoji","Noto Color Emoji",sans-serif`;
      ctx.fillText(st.emoji, st.x * outW, st.y * outH);
      ctx.restore();
    }

    // Step 5: Draw text overlays
    const textFontSize = Math.max(24, Math.round(Math.min(outW, outH) * 0.056));
    for (const txt of edit.texts) {
      ctx.save();
      ctx.font = `800 ${textFontSize}px system-ui, -apple-system, sans-serif`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      const cx = txt.x * outW;
      const cy = txt.y * outH;
      const metrics = ctx.measureText(txt.text);
      const padX = textFontSize * 0.65;
      const padY = textFontSize * 0.35;
      const boxW = metrics.width + padX * 2;
      const boxH = textFontSize + padY * 2;

      if (txt.bgMode === "pill" || txt.bgMode === "solid") {
        ctx.fillStyle = txt.bgMode === "solid" ? "rgba(0,0,0,0.84)" : "rgba(0,0,0,0.54)";
        const rx = cx - boxW / 2;
        const ry = cy - boxH / 2;
        const radius = boxH / 2;
        ctx.beginPath();
        ctx.roundRect(rx, ry, boxW, boxH, radius);
        ctx.fill();
      } else {
        ctx.shadowColor = "rgba(0,0,0,0.75)";
        ctx.shadowBlur = 12;
      }

      ctx.fillStyle = txt.color;
      ctx.fillText(txt.text, cx, cy);
      ctx.restore();
    }

    const blob = await new Promise<Blob | null>((resolve) =>
      outCanvas.toBlob((b) => resolve(b), "image/jpeg", 0.92)
    );
    if (!blob) return file;
    const baseName = file.name.replace(/\.[^.]+$/, "");
    return new File([blob], `${baseName}-edited.jpg`, { type: "image/jpeg" });
  } finally {
    URL.revokeObjectURL(url);
  }
}

export default function StoryComposerPage() {
  const { user, profile } = useAuth();
  const nav = useNavigate();
  const palette = useStoryThemePalette();

  const [tab, setTab] = useState<"photos" | "video" | "record">("photos");
  const [files, setFiles] = useState<File[]>([]);
  const [activeIdx, setActiveIdx] = useState(0);
  const [caption, setCaption] = useState("");
  const [fileCaptions, setFileCaptions] = useState<Record<number, string>>({});
  const [busy, setBusy] = useState(false);
  const [stages, setStages] = useState<UploadStage[]>([]);

  // Per-image edits & tools
  const [editsByIdx, setEditsByIdx] = useState<Record<number, ImageEditState>>({});
  const [activeTool, setActiveTool] = useState<
    null | "music" | "crop" | "grade" | "sticker" | "text" | "draw"
  >(null);
  const [drawColor, setDrawColor] = useState<string>("#FFFFFF");
  const [draftStroke, setDraftStroke] = useState<Stroke | null>(null);
  const [textModalOpen, setTextModalOpen] = useState(false);
  const [newTextValue, setNewTextValue] = useState("");
  const [newTextColor, setNewTextColor] = useState<string>("#FFFFFF");
  const [newTextBg, setNewTextBg] = useState<"none" | "pill" | "solid">("pill");

  // Rotated upright preview & natural ratio for WYSIWYG resizable crop
  const [rotatedPreviewUrl, setRotatedPreviewUrl] = useState<string | null>(null);
  const [rotatedSize, setRotatedSize] = useState<{ width: number; height: number }>({
    width: 9,
    height: 16,
  });

  // Music attachment
  const [attachedMusic, setAttachedMusic] = useState<StoryMusicAttachment | null>(null);
  const [musicResults, setMusicResults] = useState<MusicTrack[]>([]);
  const [musicQuery, setMusicQuery] = useState("");
  const [musicLoading, setMusicLoading] = useState(false);
  const [previewTrackId, setPreviewTrackId] = useState<string | null>(null);
  const previewAudioRef = useRef<HTMLAudioElement | null>(null);

  // Caption emoji strip & @mention picker
  const [showCaptionEmoji, setShowCaptionEmoji] = useState(false);
  const [showMentionSheet, setShowMentionSheet] = useState(false);
  const [mentionQuery, setMentionQuery] = useState("");
  const [allProfiles, setAllProfiles] = useState<SimpleProfile[]>([]);
  const [profilesLoaded, setProfilesLoaded] = useState(false);

  // Audience control (Visible to All vs Hidden from selected Flickers — no Close Friends)
  const initialPrefs = useMemo(() => loadStoryPrivacyPrefs(user?.id), [user?.id]);
  const [audienceMode, setAudienceMode] = useState<StoryAudienceMode>(initialPrefs.lastMode);
  const [excludedIds, setExcludedIds] = useState<string[]>(initialPrefs.excludedIds);
  const [audienceSheetOpen, setAudienceSheetOpen] = useState(false);
  const [privacySearch, setPrivacySearch] = useState("");

  // Draft state
  const [draftAvailable, setDraftAvailable] = useState<StoryDraftMetadata | null>(null);
  const [draftSavedToast, setDraftSavedToast] = useState(false);

  // Recording state
  const [recording, setRecording] = useState(false);
  const [recordDuration, setRecordDuration] = useState(0);
  const [facing, setFacing] = useState<"user" | "environment">("user");
  const [recordedVideoUrl, setRecordedVideoUrl] = useState<string | null>(null);

  // Upload tracking
  const [uploadDuration, setUploadDuration] = useState(0);
  const [overallUploadProgress, setOverallUploadProgress] = useState(0);

  const stageRef = useRef<HTMLDivElement | null>(null);
  const cropStageRef = useRef<HTMLDivElement | null>(null);
  const drawCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const captionInputRef = useRef<HTMLInputElement | null>(null);
  const videoPreviewRef = useRef<HTMLVideoElement | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const recordTimerRef = useRef<number | null>(null);
  const uploadTimerRef = useRef<number | null>(null);
  const dragOverlayRef = useRef<{ type: "text" | "sticker"; id: string } | null>(null);
  const cropDragRef = useRef<{
    handle: CropDragHandle;
    startX: number;
    startY: number;
    startBox: CropBox;
  } | null>(null);

  // Keep saved privacy prefs synced on user change
  useEffect(() => {
    const prefs = loadStoryPrivacyPrefs(user?.id);
    setAudienceMode(prefs.lastMode);
    setExcludedIds(prefs.excludedIds);
  }, [user?.id]);

  // Persist privacy prefs
  useEffect(() => {
    saveStoryPrivacyPrefs(user?.id, {
      excludedIds,
      lastMode: audienceMode,
    });
  }, [user?.id, excludedIds, audienceMode]);

  // Object URLs for selected files
  const fileUrls = useMemo(() => files.map((f) => URL.createObjectURL(f)), [files]);
  useEffect(() => {
    return () => {
      fileUrls.forEach((u) => URL.revokeObjectURL(u));
    };
  }, [fileUrls]);

  // Bounds check for activeIdx
  useEffect(() => {
    if (files.length === 0) {
      setActiveIdx(0);
    } else if (activeIdx >= files.length) {
      setActiveIdx(files.length - 1);
    }
  }, [files.length, activeIdx]);

  // Stop music preview on unmount
  useEffect(() => {
    return () => {
      if (previewAudioRef.current) {
        previewAudioRef.current.pause();
        previewAudioRef.current.src = "";
        previewAudioRef.current = null;
      }
    };
  }, []);

  // Load contacts lazily when mention or audience sheet opens
  const ensureProfilesLoaded = async () => {
    if (profilesLoaded || !user) return;
    try {
      const { data } = await supabase
        .from("profiles")
        .select("id, handle, display_name, avatar_url")
        .neq("id", user.id)
        .order("display_name", { ascending: true })
        .limit(250);
      setAllProfiles((data ?? []) as SimpleProfile[]);
      setProfilesLoaded(true);
    } catch {
      /* ignore */
    }
  };

  useEffect(() => {
    if (showMentionSheet || audienceSheetOpen) {
      void ensureProfilesLoaded();
    }
  }, [showMentionSheet, audienceSheetOpen]);

  // Music picker trending + search
  useEffect(() => {
    if (activeTool !== "music") {
      if (previewAudioRef.current) {
        previewAudioRef.current.pause();
        setPreviewTrackId(null);
      }
      return;
    }

    let cancelled = false;
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      setMusicLoading(true);
      try {
        const q = musicQuery.trim();
        const tracks = q
          ? (await searchAudiusCatalog(q, controller.signal)).tracks
          : await fetchTrendingTracks({ limit: 20, signal: controller.signal });
        if (!cancelled) {
          setMusicResults(tracks.filter((t) => t.streamable));
        }
      } catch {
        /* ignore aborted */
      } finally {
        if (!cancelled) setMusicLoading(false);
      }
    }, musicQuery.trim() ? 320 : 0);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [activeTool, musicQuery]);

  // Check for saved draft on mount
  useEffect(() => {
    (async () => {
      try {
        const draft = await loadStoryDraft();
        if (draft && draft.metadata) {
          setDraftAvailable(draft.metadata);
        }
      } catch {
        /* ignore */
      }
    })();
  }, []);

  const resumeDraft = async () => {
    void triggerLightHaptic();
    try {
      const res = await loadStoryDraft();
      if (!res) return;
      setTab(res.metadata.tab);
      setFacing(res.metadata.facing);
      setRecordDuration(res.metadata.recordDuration);
      if (typeof res.metadata.caption === "string") {
        setCaption(res.metadata.caption);
      }
      if (res.videoBlob && res.videoUrl) {
        const ext = res.metadata.mimeType?.includes("mp4") ? "mp4" : "webm";
        const file = new File(
          [res.videoBlob],
          res.metadata.fileName || `draft-recording-${Date.now()}.${ext}`,
          { type: res.metadata.mimeType || "video/webm" }
        );
        setFiles([file]);
        setRecordedVideoUrl(res.videoUrl);
      }
      setDraftAvailable(null);
      toast.success("Story draft resumed!");
    } catch {
      toast.error("Failed to load draft.");
    }
  };

  const discardDraft = async () => {
    void triggerLightHaptic();
    await clearStoryDraft();
    setDraftAvailable(null);
    toast("Story draft discarded.");
  };

  const saveCurrentDraft = async () => {
    void triggerLightHaptic();
    try {
      let videoBlobToSave: Blob | null = null;
      if (recording) stopRecording();
      if (files.length > 0) {
        videoBlobToSave = files[0];
      } else if (chunksRef.current.length > 0) {
        videoBlobToSave = new Blob(chunksRef.current, { type: "video/webm" });
      }
      await saveStoryDraft({
        tab,
        recordDuration,
        facing,
        videoBlob: videoBlobToSave,
        fileName: files[0]?.name,
        caption,
      });
      setDraftSavedToast(true);
      setTimeout(() => setDraftSavedToast(false), 3000);
      toast.success("Draft saved! You can pick it back up later.");
    } catch {
      toast.error("Failed to save draft.");
    }
  };

  // Auto-save draft on leave
  useEffect(() => {
    const onLeave = () => {
      if (files.length > 0 || chunksRef.current.length > 0 || (tab === "record" && recordDuration > 0)) {
        const blob =
          files[0] ||
          (chunksRef.current.length > 0 ? new Blob(chunksRef.current, { type: "video/webm" }) : null);
        void saveStoryDraft({
          tab,
          recordDuration,
          facing,
          videoBlob: blob,
          fileName: files[0]?.name,
          caption,
        });
      }
    };
    window.addEventListener("beforeunload", onLeave);
    return () => {
      window.removeEventListener("beforeunload", onLeave);
    };
  }, [tab, recordDuration, facing, files, caption]);

  // Camera stream when tab === "record" & no files selected
  useEffect(() => {
    if (tab !== "record" || files.length > 0) {
      stopCameraStream();
      return;
    }

    let active = true;
    (async () => {
      try {
        stopCameraStream();
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: facing, width: { ideal: 1080 }, height: { ideal: 1920 } },
          audio: true,
        });
        if (!active) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        mediaStreamRef.current = stream;
        if (videoPreviewRef.current) {
          videoPreviewRef.current.srcObject = stream;
        }
      } catch {
        toast.error("Camera or microphone permission was denied.");
      }
    })();

    return () => {
      active = false;
      stopCameraStream();
    };
  }, [tab, facing, files.length]);

  const stopCameraStream = () => {
    if (mediaStreamRef.current) {
      mediaStreamRef.current.getTracks().forEach((t) => t.stop());
      mediaStreamRef.current = null;
    }
  };

  const startRecording = () => {
    if (!mediaStreamRef.current) {
      toast.error("Camera is not available.");
      return;
    }
    void triggerLightHaptic();
    chunksRef.current = [];
    setRecordDuration(0);
    setRecordedVideoUrl(null);
    try {
      const mimeType = MediaRecorder.isTypeSupported("video/webm;codecs=vp9,opus")
        ? "video/webm;codecs=vp9,opus"
        : MediaRecorder.isTypeSupported("video/mp4")
        ? "video/mp4"
        : "video/webm";

      const recorder = new MediaRecorder(mediaStreamRef.current, { mimeType });
      mediaRecorderRef.current = recorder;

      recorder.ondataavailable = (e) => {
        if (e.data && e.data.size > 0) chunksRef.current.push(e.data);
      };
      recorder.onstop = () => {
        const blob = new Blob(chunksRef.current, { type: mimeType });
        const videoUrl = URL.createObjectURL(blob);
        setRecordedVideoUrl(videoUrl);
        const ext = mimeType.includes("mp4") ? "mp4" : "webm";
        const file = new File([blob], `story-recording-${Date.now()}.${ext}`, { type: mimeType });
        setFiles([file]);
      };

      recorder.start(200);
      setRecording(true);
      const startTime = Date.now();
      recordTimerRef.current = window.setInterval(() => {
        const elapsed = (Date.now() - startTime) / 1000;
        setRecordDuration(elapsed);
        if (elapsed >= MAX_RECORD_SECONDS) stopRecording();
      }, 100);
    } catch {
      toast.error("Failed to start video recording.");
    }
  };

  const stopRecording = () => {
    void triggerLightHaptic();
    if (recordTimerRef.current) {
      clearInterval(recordTimerRef.current);
      recordTimerRef.current = null;
    }
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== "inactive") {
      mediaRecorderRef.current.stop();
    }
    setRecording(false);
  };

  const clearAllMedia = () => {
    if (recordedVideoUrl) URL.revokeObjectURL(recordedVideoUrl);
    setRecordedVideoUrl(null);
    setFiles([]);
    setFileCaptions({});
    setEditsByIdx({});
    setActiveIdx(0);
    setActiveTool(null);
    setRecordDuration(0);
  };

  // Upload progress tracking
  useEffect(() => {
    if (!busy) {
      if (uploadTimerRef.current) {
        clearInterval(uploadTimerRef.current);
        uploadTimerRef.current = null;
      }
      setUploadDuration(0);
      setOverallUploadProgress(0);
      return;
    }
    const start = Date.now();
    uploadTimerRef.current = window.setInterval(() => {
      setUploadDuration((Date.now() - start) / 1000);
    }, 200);
    return () => {
      if (uploadTimerRef.current) clearInterval(uploadTimerRef.current);
    };
  }, [busy]);

  useEffect(() => {
    if (stages.length === 0) {
      setOverallUploadProgress(0);
      return;
    }
    const sum = stages.reduce((acc, curr) => acc + curr.progress, 0);
    setOverallUploadProgress(Math.round(sum / stages.length));
  }, [stages]);

  // Active item & edits
  const activeFile = files[activeIdx] || null;
  const activeUrl = fileUrls[activeIdx] || null;
  const activeIsVideo = activeFile ? isVideoFile(activeFile) : false;
  const currentEdit = editsByIdx[activeIdx] || EMPTY_EDIT;
  const activeCaptionValue = files.length > 1 ? fileCaptions[activeIdx] ?? caption : caption;

  const setActiveCaptionValue = (val: string) => {
    if (files.length > 1) {
      setFileCaptions((prev) => ({ ...prev, [activeIdx]: val }));
    } else {
      setCaption(val);
    }
  };

  const updateCurrentEdit = (updater: (prev: ImageEditState) => ImageEditState) => {
    setEditsByIdx((prev) => {
      const base = prev[activeIdx] || EMPTY_EDIT;
      return { ...prev, [activeIdx]: updater(base) };
    });
  };

  // Keep upright rotated preview bitmap synced so resizable crop handles & overlays align 1:1
  useEffect(() => {
    if (!activeUrl || activeIsVideo) {
      setRotatedPreviewUrl(null);
      return;
    }
    let cancelled = false;
    let tempObjectUrl: string | null = null;

    loadImageElement(activeUrl)
      .then((img) => {
        if (cancelled) return;
        const rot = currentEdit.rotation;
        const rw = rot % 180 === 90 ? img.naturalHeight : img.naturalWidth;
        const rh = rot % 180 === 90 ? img.naturalWidth : img.naturalHeight;
        setRotatedSize({ width: Math.max(1, rw), height: Math.max(1, rh) });

        if (rot === 0) {
          setRotatedPreviewUrl(activeUrl);
          return;
        }

        const scale = Math.min(1, 1400 / Math.max(rw, rh));
        const cw = Math.max(2, Math.round(rw * scale));
        const ch = Math.max(2, Math.round(rh * scale));
        const c = document.createElement("canvas");
        c.width = cw;
        c.height = ch;
        const ctx = c.getContext("2d");
        if (!ctx) {
          setRotatedPreviewUrl(activeUrl);
          return;
        }
        ctx.translate(cw / 2, ch / 2);
        ctx.rotate((rot * Math.PI) / 180);
        const dw = rot % 180 === 90 ? ch : cw;
        const dh = rot % 180 === 90 ? cw : ch;
        ctx.drawImage(img, -dw / 2, -dh / 2, dw, dh);
        c.toBlob(
          (blob) => {
            if (cancelled || !blob) return;
            tempObjectUrl = URL.createObjectURL(blob);
            setRotatedPreviewUrl(tempObjectUrl);
          },
          "image/jpeg",
          0.9
        );
      })
      .catch(() => {
        if (!cancelled) setRotatedPreviewUrl(activeUrl);
      });

    return () => {
      cancelled = true;
      if (tempObjectUrl) URL.revokeObjectURL(tempObjectUrl);
    };
  }, [activeUrl, activeIsVideo, currentEdit.rotation]);

  // Render drawing canvas whenever strokes / draftStroke / cropBox change
  useEffect(() => {
    const canvas = drawCanvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    if (rect.width > 0 && rect.height > 0) {
      canvas.width = Math.round(rect.width * dpr);
      canvas.height = Math.round(rect.height * dpr);
    }
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    const list = draftStroke ? [...currentEdit.strokes, draftStroke] : currentEdit.strokes;
    for (const stroke of list) {
      if (stroke.points.length < 2) continue;
      ctx.save();
      ctx.strokeStyle = stroke.color;
      ctx.lineWidth = stroke.width * dpr;
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      ctx.beginPath();
      ctx.moveTo(stroke.points[0].x * canvas.width, stroke.points[0].y * canvas.height);
      for (let i = 1; i < stroke.points.length; i++) {
        ctx.lineTo(stroke.points[i].x * canvas.width, stroke.points[i].y * canvas.height);
      }
      ctx.stroke();
      ctx.restore();
    }
  }, [
    currentEdit.strokes,
    draftStroke,
    activeIdx,
    currentEdit.cropBox,
    currentEdit.rotation,
    activeTool,
    files.length,
  ]);

  const getNormalizedPoint = (e: React.PointerEvent): { x: number; y: number } => {
    const box = stageRef.current?.getBoundingClientRect();
    if (!box || box.width === 0 || box.height === 0) return { x: 0.5, y: 0.5 };
    return {
      x: Math.max(0.02, Math.min(0.98, (e.clientX - box.left) / box.width)),
      y: Math.max(0.02, Math.min(0.98, (e.clientY - box.top) / box.height)),
    };
  };

  const handleStagePointerDown = (e: React.PointerEvent) => {
    if (activeTool !== "draw" || activeIsVideo) return;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    const pt = getNormalizedPoint(e);
    setDraftStroke({ color: drawColor, width: 4.5, points: [pt, pt] });
  };

  const handleStagePointerMove = (e: React.PointerEvent) => {
    if (dragOverlayRef.current) {
      const pt = getNormalizedPoint(e);
      const target = dragOverlayRef.current;
      updateCurrentEdit((prev) =>
        target.type === "text"
          ? {
              ...prev,
              texts: prev.texts.map((t) => (t.id === target.id ? { ...t, x: pt.x, y: pt.y } : t)),
            }
          : {
              ...prev,
              stickers: prev.stickers.map((s) =>
                s.id === target.id ? { ...s, x: pt.x, y: pt.y } : s
              ),
            }
      );
      return;
    }

    if (activeTool !== "draw" || !draftStroke) return;
    const pt = getNormalizedPoint(e);
    setDraftStroke((prev) => (prev ? { ...prev, points: [...prev.points, pt] } : null));
  };

  const handleStagePointerUp = () => {
    dragOverlayRef.current = null;
    if (activeTool === "draw" && draftStroke) {
      const finalized = draftStroke;
      setDraftStroke(null);
      updateCurrentEdit((prev) => ({ ...prev, strokes: [...prev.strokes, finalized] }));
    }
  };

  // Interactive Resizable Crop Pointer Handlers
  const startCropDrag = (handle: CropDragHandle, e: React.PointerEvent) => {
    e.stopPropagation();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    cropDragRef.current = {
      handle,
      startX: e.clientX,
      startY: e.clientY,
      startBox: { ...currentEdit.cropBox },
    };
  };

  const moveCropDrag = (e: React.PointerEvent) => {
    const drag = cropDragRef.current;
    const container = cropStageRef.current;
    if (!drag || !container) return;
    const rect = container.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    const dx = (e.clientX - drag.startX) / rect.width;
    const dy = (e.clientY - drag.startY) / rect.height;
    const sb = drag.startBox;

    if (drag.handle === "move") {
      const next = clampCropBox({
        x: sb.x + dx,
        y: sb.y + dy,
        w: sb.w,
        h: sb.h,
      });
      updateCurrentEdit((prev) => ({ ...prev, cropBox: next }));
      return;
    }

    let left = sb.x;
    let top = sb.y;
    let right = sb.x + sb.w;
    let bottom = sb.y + sb.h;

    if (drag.handle.includes("w")) {
      left = Math.max(0, Math.min(right - MIN_CROP_SIZE, sb.x + dx));
    }
    if (drag.handle.includes("e")) {
      right = Math.min(1, Math.max(left + MIN_CROP_SIZE, sb.x + sb.w + dx));
    }
    if (drag.handle.includes("n")) {
      top = Math.max(0, Math.min(bottom - MIN_CROP_SIZE, sb.y + dy));
    }
    if (drag.handle.includes("s")) {
      bottom = Math.min(1, Math.max(top + MIN_CROP_SIZE, sb.y + sb.h + dy));
    }

    updateCurrentEdit((prev) => ({
      ...prev,
      cropPreset: "free",
      cropBox: clampCropBox({
        x: left,
        y: top,
        w: right - left,
        h: bottom - top,
      }),
    }));
  };

  const endCropDrag = () => {
    cropDragRef.current = null;
  };

  const handleRotate = () => {
    if (activeIsVideo) {
      toast("Rotation applies to photo stories");
      return;
    }
    void triggerLightHaptic();
    updateCurrentEdit((prev) => ({
      ...prev,
      rotation: (((prev.rotation + 90) % 360) as 0 | 90 | 180 | 270),
      cropBox: DEFAULT_CROP_BOX,
      cropPreset: "free",
    }));
  };

  const handleCropPreset = (preset: CropPreset) => {
    void triggerLightHaptic();
    const imgAspect = rotatedSize.width / Math.max(1, rotatedSize.height);
    const nextBox = computePresetCropBox(preset, imgAspect);
    updateCurrentEdit((prev) => ({
      ...prev,
      cropPreset: preset,
      cropBox: nextBox,
    }));
  };

  const handleAddSticker = (emoji: string) => {
    void triggerLightHaptic();
    updateCurrentEdit((prev) => ({
      ...prev,
      stickers: [
        ...prev.stickers,
        {
          id: `st-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          emoji,
          x: 0.45 + (prev.stickers.length % 3) * 0.06,
          y: 0.42 + (prev.stickers.length % 3) * 0.06,
        },
      ],
    }));
    setActiveTool(null);
  };

  const handleAddTextOverlay = (e: React.FormEvent) => {
    e.preventDefault();
    const txt = newTextValue.trim();
    if (!txt) {
      setTextModalOpen(false);
      return;
    }
    void triggerLightHaptic();
    updateCurrentEdit((prev) => ({
      ...prev,
      texts: [
        ...prev.texts,
        {
          id: `tx-${Date.now()}`,
          text: txt,
          color: newTextColor,
          bgMode: newTextBg,
          x: 0.5,
          y: 0.42 + (prev.texts.length % 3) * 0.09,
        },
      ],
    }));
    setNewTextValue("");
    setTextModalOpen(false);
    setActiveTool(null);
  };

  const toggleMusicPreview = (track: MusicTrack) => {
    const src = track.streamUrl || buildAudiusStreamUrl(track.id);
    if (!previewAudioRef.current) {
      previewAudioRef.current = new Audio();
    }
    const audio = previewAudioRef.current;
    if (previewTrackId === track.id && !audio.paused) {
      audio.pause();
      setPreviewTrackId(null);
      return;
    }
    audio.src = src;
    audio.play().catch(() => {});
    setPreviewTrackId(track.id);
    audio.onended = () => setPreviewTrackId(null);
  };

  const selectStoryMusic = (track: MusicTrack) => {
    void triggerLightHaptic();
    if (previewAudioRef.current) {
      previewAudioRef.current.pause();
      setPreviewTrackId(null);
    }
    setAttachedMusic({
      id: track.id,
      title: track.title,
      artist: track.artist.name,
      artworkUrl: track.artworkUrl || track.artworkSmallUrl || null,
      streamUrl: track.streamUrl || buildAudiusStreamUrl(track.id),
    });
    setActiveTool(null);
    toast.success(`Added "${track.title}"`);
  };

  const insertMention = (handle: string) => {
    const clean = handle.replace(/^@/, "").trim();
    if (!clean) return;
    const base = activeCaptionValue;
    const next = base.endsWith("@")
      ? `${base}${clean} `
      : base && !base.endsWith(" ")
      ? `${base} @${clean} `
      : `${base}@${clean} `;
    setActiveCaptionValue(next.slice(0, 220));
    setShowMentionSheet(false);
    setMentionQuery("");
    window.setTimeout(() => captionInputRef.current?.focus(), 40);
  };

  const submit = async () => {
    if (!user || files.length === 0 || busy) return;
    setBusy(true);

    if (previewAudioRef.current) {
      previewAudioRef.current.pause();
      setPreviewTrackId(null);
    }

    const initial: UploadStage[] = files.map((f) => ({
      label: `Uploading ${f.name}`,
      progress: 5,
      status: "active",
    }));
    setStages(initial);

    try {
      let firstStoryId: string | null = null;
      const allMentionedHandles = new Set<string>();

      for (let i = 0; i < files.length; i++) {
        const rawFile = files[i];
        if (rawFile.size > 50 * 1024 * 1024) {
          toast.error(`${rawFile.name} is over 50MB`);
          continue;
        }

        const isVideo = isVideoFile(rawFile);
        const f = isVideo
          ? rawFile
          : await bakeEditedImageFile(rawFile, editsByIdx[i], palette);
        const ext = f.name.split(".").pop() || (isVideo ? "mp4" : "jpg");
        const path = `${user.id}/story-${crypto.randomUUID()}.${ext}`;

        const tick = window.setInterval(() => {
          setStages((s) =>
            s.map((x, idx) =>
              idx === i && x.progress < 88 ? { ...x, progress: x.progress + 6 } : x
            )
          );
        }, 200);

        const { error: upErr } = await supabase.storage
          .from("media")
          .upload(path, f, { contentType: f.type });

        window.clearInterval(tick);
        if (upErr) throw upErr;

        setStages((s) =>
          s.map((x, idx) =>
            idx === i ? { ...x, progress: 95, label: `Publishing ${f.name}` } : x
          )
        );

        const url = supabase.storage.from("media").getPublicUrl(path).data.publicUrl;
        const perCaption = ((files.length > 1 ? fileCaptions[i] : undefined) ?? caption).trim();
        const mentions = extractMentionHandles(perCaption);
        mentions.forEach((m) => allMentionedHandles.add(m));

        const encodedCaption = encodeStoryCaption({
          caption: perCaption,
          mentions,
          music: attachedMusic,
          audience: audienceMode,
          excludedIds: audienceMode === "exclude" ? excludedIds : [],
        });

        const { data: inserted, error } = await supabase
          .from("stories")
          .insert({
            author_id: user.id,
            image_url: url,
            media_type: isVideo ? "video" : "image",
            caption: encodedCaption,
          })
          .select("id")
          .single();

        if (error) throw error;
        if (!firstStoryId && inserted?.id) firstStoryId = String(inserted.id);

        setStages((s) =>
          s.map((x, idx) =>
            idx === i ? { ...x, progress: 100, status: "done", label: `Posted ${f.name}` } : x
          )
        );
      }

      const { data: allUsers } = await supabase
        .from("profiles")
        .select("id, handle")
        .neq("id", user.id)
        .limit(500);

      const userRows = (allUsers ?? []) as Array<{ id: string; handle: string }>;
      const decodedRule = {
        caption: "",
        mentions: [],
        music: null,
        audience: audienceMode,
        excludedIds,
      };
      const visibleRecipients = userRows
        .filter((r) => canUserViewStory(decodedRule, user.id, r.id))
        .map((r) => r.id);

      const storyUrl = firstStoryId ? `/?story=${encodeURIComponent(firstStoryId)}` : "/";
      if (visibleRecipients.length > 0) {
        notify({
          kind: "story",
          message: `${files.length} new ${files.length === 1 ? "story" : "stories"}`,
          actor: { id: user.id, handle: profile?.handle, display_name: profile?.display_name },
          recipients: visibleRecipients,
          url: storyUrl,
          data: firstStoryId ? { story_id: firstStoryId, resourceId: firstStoryId } : undefined,
          dedupe_id: `story:${user.id}:${firstStoryId || Date.now()}`,
        });
      }

      if (allMentionedHandles.size > 0) {
        const mentionedIds = userRows
          .filter(
            (r) =>
              allMentionedHandles.has(r.handle.toLowerCase()) &&
              canUserViewStory(decodedRule, user.id, r.id)
          )
          .map((r) => r.id);
        if (mentionedIds.length > 0) {
          notify({
            kind: "mention",
            title: `${profile?.handle ? `@${profile.handle}` : "Someone"} mentioned you in a story`,
            message: "Tap to view their story",
            actor: { id: user.id, handle: profile?.handle, display_name: profile?.display_name },
            recipients: mentionedIds,
            url: storyUrl,
            data: firstStoryId ? { story_id: firstStoryId, resourceId: firstStoryId } : undefined,
            dedupe_id: `story-mention:${user.id}:${firstStoryId || Date.now()}`,
          });
        }
      }

      void triggerSuccessHaptic();
      setCaption("");
      setFileCaptions({});
      setEditsByIdx({});
      setAttachedMusic(null);
      await clearStoryDraft();

      setTimeout(() => {
        setStages([]);
        nav("/");
      }, 750);
    } catch (e) {
      setStages((s) =>
        s.map((x) => (x.status === "active" ? { ...x, status: "error", detail: "failed" } : x))
      );
      toast.error((e as Error).message);
      setTimeout(() => setStages([]), 4000);
    } finally {
      setBusy(false);
    }
  };

  const filteredMentionProfiles = useMemo(() => {
    const q = mentionQuery.trim().toLowerCase();
    return allProfiles
      .filter(
        (p) =>
          !q ||
          p.handle.toLowerCase().includes(q) ||
          (p.display_name || "").toLowerCase().includes(q)
      )
      .slice(0, 30);
  }, [allProfiles, mentionQuery]);

  const filteredPrivacyProfiles = useMemo(() => {
    const q = privacySearch.trim().toLowerCase();
    return allProfiles.filter(
      (p) =>
        !q ||
        p.handle.toLowerCase().includes(q) ||
        (p.display_name || "").toLowerCase().includes(q)
    );
  }, [allProfiles, privacySearch]);

  // ------------------------------------------------------------------
  // RENDER 1: THEME-GRADED MEDIA PICKER / CAMERA RECORDER
  // ------------------------------------------------------------------
  if (files.length === 0) {
    return (
      <div
        className="min-h-[100dvh] w-full flex flex-col justify-between p-4 sm:p-6 md:p-8 select-none overflow-y-auto"
        style={{
          ...palette.backdropStyle,
          color: palette.surfaceText,
          paddingTop: "max(1rem, env(safe-area-inset-top))",
          paddingBottom: "max(1.5rem, env(safe-area-inset-bottom))",
        }}
      >
        {recording && (
          <div className="fixed top-0 inset-x-0 z-[100] h-1 bg-black/20">
            <div
              className="h-full transition-all duration-100"
              style={{
                width: `${Math.min(100, (recordDuration / MAX_RECORD_SECONDS) * 100)}%`,
                backgroundColor: "#ef4444",
              }}
            />
          </div>
        )}

        <div className="w-full max-w-2xl mx-auto flex-1 flex flex-col">
          <header className="flex items-center justify-between gap-4 mb-6">
            <button
              type="button"
              onClick={() => nav("/")}
              className="w-11 h-11 rounded-full flex items-center justify-center transition cursor-pointer shrink-0 border"
              style={{
                backgroundColor: palette.pillBg,
                borderColor: palette.pillBorder,
                color: palette.pillText,
              }}
              aria-label="Back to feed"
            >
              <X className="w-5 h-5" />
            </button>

            <div className="text-center min-w-0">
              <h1 className="font-display text-xl sm:text-2xl font-bold tracking-tight truncate">
                Create Story
              </h1>
              <p className="text-xs truncate" style={{ color: palette.surfaceMutedText }}>
                {palette.label} palette · Visible for 24 hours
              </p>
            </div>

            <div className="w-11 shrink-0" />
          </header>

          {/* Saved draft banner */}
          <AnimatePresence>
            {draftAvailable && (
              <motion.div
                initial={{ opacity: 0, y: -8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -8 }}
                className="mb-5 p-3.5 rounded-2xl backdrop-blur-xl border flex items-center justify-between gap-3 shadow-xl"
                style={{
                  backgroundColor: palette.surfaceBg,
                  borderColor: palette.accentHex,
                  color: palette.surfaceText,
                }}
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div
                    className="w-10 h-10 rounded-xl flex items-center justify-center shrink-0"
                    style={{ background: palette.accentGradient, color: palette.accentForegroundHex }}
                  >
                    <Bookmark className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <p className="text-xs font-bold">Resume Saved Draft</p>
                    <p className="text-[11px] truncate" style={{ color: palette.surfaceMutedText }}>
                      Saved{" "}
                      {new Date(draftAvailable.savedAt).toLocaleTimeString([], {
                        hour: "2-digit",
                        minute: "2-digit",
                      })}
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={discardDraft}
                    className="w-9 h-9 rounded-xl flex items-center justify-center hover:text-rose-500 transition cursor-pointer"
                    aria-label="Discard saved draft"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={resumeDraft}
                    className="px-4 py-2 rounded-full text-xs font-extrabold transition cursor-pointer whitespace-nowrap"
                    style={palette.ctaStyle}
                  >
                    Resume
                  </button>
                </div>
              </motion.div>
            )}
          </AnimatePresence>

          {/* Segmented mode selector */}
          <div
            className="flex gap-1.5 mb-6 p-1.5 rounded-full border max-w-md w-full mx-auto backdrop-blur-xl"
            style={{
              backgroundColor: palette.pillBg,
              borderColor: palette.pillBorder,
            }}
          >
            {(
              [
                { id: "photos", label: "Bulk Photos" },
                { id: "video", label: "Upload Video" },
                { id: "record", label: "Record Clip" },
              ] as const
            ).map((t) => {
              const active = tab === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setTab(t.id)}
                  className="flex-1 py-2.5 px-3 rounded-full text-xs font-bold transition whitespace-nowrap cursor-pointer"
                  style={
                    active
                      ? palette.ctaStyle
                      : { color: palette.surfaceMutedText, backgroundColor: "transparent" }
                  }
                >
                  {t.label}
                </button>
              );
            })}
          </div>

          {tab !== "record" ? (
            <label
              className="block max-w-xl w-full mx-auto border-2 border-dashed rounded-3xl p-10 sm:p-14 text-center cursor-pointer backdrop-blur-xl transition shadow-xl hover:brightness-105"
              style={{
                backgroundColor: palette.surfaceBg,
                borderColor: palette.surfaceBorder,
                color: palette.surfaceText,
              }}
            >
              <div
                className="w-16 h-16 mx-auto mb-4 rounded-2xl flex items-center justify-center shadow-lg"
                style={palette.ctaStyle}
              >
                {tab === "video" ? <Video className="w-7 h-7" /> : <Upload className="w-7 h-7" />}
              </div>
              <p className="text-base sm:text-lg font-bold">
                {tab === "photos" ? "Choose photos for your story" : "Choose a video (≤50MB)"}
              </p>
              <p className="text-xs sm:text-sm mt-2" style={{ color: palette.surfaceMutedText }}>
                Resize crop frames, apply {palette.label} color grading, attach music, text, stickers &amp; captions
              </p>
              <input
                type="file"
                hidden
                multiple={tab === "photos"}
                accept={tab === "photos" ? "image/*" : "video/*"}
                onChange={(e) => {
                  const picked = Array.from(e.target.files ?? []);
                  if (picked.length > 0) {
                    setFiles(picked);
                    setActiveIdx(0);
                  }
                }}
              />
            </label>
          ) : (
            <div
              className="relative aspect-[9/16] max-h-[70vh] mx-auto rounded-3xl overflow-hidden bg-black border shadow-2xl flex flex-col justify-between p-4"
              style={{ borderColor: palette.surfaceBorder }}
            >
              <div className="flex items-center justify-between z-20">
                <div className="px-3 py-1.5 rounded-full bg-black/65 backdrop-blur border border-white/15 text-xs font-mono font-bold text-white flex items-center gap-2 tabular-nums">
                  <span
                    className={`w-2.5 h-2.5 rounded-full ${recording ? "bg-rose-500 animate-ping" : ""}`}
                    style={!recording ? { backgroundColor: palette.accentHex } : undefined}
                  />
                  <span>
                    {formatDuration(recordDuration)} / {formatDuration(MAX_RECORD_SECONDS)}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setFacing((f) => (f === "user" ? "environment" : "user"))}
                  className="w-10 h-10 rounded-full bg-black/65 backdrop-blur border border-white/15 text-white flex items-center justify-center transition cursor-pointer"
                  title="Flip Camera"
                  aria-label="Flip Camera"
                >
                  <RefreshCw className="w-4 h-4" />
                </button>
              </div>

              <div className="absolute inset-0 z-0">
                <video
                  ref={videoPreviewRef}
                  autoPlay
                  playsInline
                  muted
                  onError={(e) => e.preventDefault()}
                  style={{ transform: facing === "user" ? "scaleX(-1)" : undefined }}
                  className="w-full h-full object-cover"
                />
              </div>

              <div className="z-20 mt-auto flex items-center justify-center pt-4">
                <button
                  type="button"
                  onClick={recording ? stopRecording : startRecording}
                  className="w-18 h-18 rounded-full border-4 bg-white flex items-center justify-center transition shadow-2xl active:scale-95 cursor-pointer"
                  style={{ borderColor: recording ? "#ef4444" : palette.accentHex }}
                  title={recording ? "Stop Recording" : "Record Video Clip"}
                >
                  {recording ? (
                    <div className="w-6 h-6 rounded-md bg-rose-500" />
                  ) : (
                    <div
                      className="w-6 h-6 rounded-full"
                      style={{ backgroundColor: palette.accentHex }}
                    />
                  )}
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    );
  }

  // ------------------------------------------------------------------
  // RENDER 2: PORTALED FULLSCREEN FLICK STORY STUDIO
  // ------------------------------------------------------------------
  const cb = currentEdit.cropBox || DEFAULT_CROP_BOX;
  const rotRatio = rotatedSize.width / Math.max(1, rotatedSize.height);
  const croppedAspect = (cb.w * rotRatio) / Math.max(0.01, cb.h);
  const activeGradeFilter = getStoryGradeCssFilter(currentEdit.colorGrade, palette);
  const audienceLabel =
    audienceMode === "exclude" && excludedIds.length > 0
      ? `Hidden from ${excludedIds.length}`
      : "Everyone";

  const editorContent = (
    <div
      className="fixed inset-0 z-[9950] flex flex-col justify-between overflow-hidden select-none"
      style={{
        ...palette.backdropStyle,
        color: "#ffffff",
      }}
    >
      {/* Top upload bar */}
      {busy && (
        <div className="fixed top-0 inset-x-0 z-[9980] h-1 bg-white/15">
          <div
            className="h-full transition-all duration-150"
            style={{
              width: `${overallUploadProgress}%`,
              ...palette.progressFillStyle,
            }}
          />
        </div>
      )}

      {/* TOP CREATIVE STUDIO HEADER */}
      <div
        className="relative z-40 flex items-center justify-between gap-2 px-3 sm:px-5 pt-3 pb-3"
        style={{
          ...palette.topScrimStyle,
          paddingTop: "max(0.75rem, env(safe-area-inset-top))",
        }}
      >
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => {
              if (busy) return;
              clearAllMedia();
            }}
            className="w-11 h-11 rounded-full backdrop-blur-md border flex items-center justify-center transition cursor-pointer"
            style={{
              backgroundColor: palette.pillBg,
              borderColor: palette.pillBorder,
              color: palette.pillText,
            }}
            aria-label="Discard media"
            title="Choose different media"
          >
            <X className="w-5 h-5" />
          </button>

          <button
            type="button"
            onClick={saveCurrentDraft}
            disabled={busy}
            className="h-11 px-3.5 rounded-full backdrop-blur-md border text-xs font-semibold flex items-center gap-1.5 transition cursor-pointer whitespace-nowrap"
            style={
              draftSavedToast
                ? { ...palette.ctaStyle, borderColor: "transparent" }
                : {
                    backgroundColor: palette.pillBg,
                    borderColor: palette.pillBorder,
                    color: palette.pillText,
                  }
            }
            title="Save draft"
          >
            {draftSavedToast ? <CheckCircle2 className="w-4 h-4" /> : <Bookmark className="w-4 h-4" />}
            <span className="hidden sm:inline">{draftSavedToast ? "Saved" : "Draft"}</span>
          </button>
        </div>

        {/* Right circular creative studio tools */}
        <div className="flex items-center gap-1.5 sm:gap-2 overflow-x-auto no-scrollbar">
          <button
            type="button"
            onClick={() => setActiveTool((t) => (t === "music" ? null : "music"))}
            className="w-11 h-11 rounded-full backdrop-blur-md border flex items-center justify-center transition shrink-0 cursor-pointer"
            style={
              attachedMusic || activeTool === "music"
                ? { ...palette.ctaStyle, borderColor: "transparent" }
                : {
                    backgroundColor: palette.pillBg,
                    borderColor: palette.pillBorder,
                    color: palette.pillText,
                  }
            }
            title="Attach Flick Music"
            aria-label="Attach Flick Music"
          >
            <Music2 className="w-4.5 h-4.5" />
          </button>

          {!activeIsVideo && (
            <button
              type="button"
              onClick={() => setActiveTool((t) => (t === "grade" ? null : "grade"))}
              className="w-11 h-11 rounded-full backdrop-blur-md border flex items-center justify-center transition shrink-0 cursor-pointer"
              style={
                activeTool === "grade" || currentEdit.colorGrade !== "none"
                  ? { ...palette.ctaStyle, borderColor: "transparent" }
                  : {
                      backgroundColor: palette.pillBg,
                      borderColor: palette.pillBorder,
                      color: palette.pillText,
                    }
              }
              title={`Color Grade (${palette.themeGradeLabel})`}
              aria-label="Color Grade"
            >
              <Sparkles className="w-4.5 h-4.5" />
            </button>
          )}

          <button
            type="button"
            onClick={() => {
              if (activeIsVideo) {
                toast("Crop & rotate apply to photo stories");
                return;
              }
              setActiveTool((t) => (t === "crop" ? null : "crop"));
            }}
            className="w-11 h-11 rounded-full backdrop-blur-md border flex items-center justify-center transition shrink-0 cursor-pointer"
            style={
              activeTool === "crop" || currentEdit.rotation !== 0 || !isFullCrop(cb)
                ? { ...palette.ctaStyle, borderColor: "transparent" }
                : {
                    backgroundColor: palette.pillBg,
                    borderColor: palette.pillBorder,
                    color: palette.pillText,
                  }
            }
            title="Resize Crop & Rotate"
            aria-label="Resize Crop & Rotate"
          >
            <Crop className="w-4.5 h-4.5" />
          </button>

          <button
            type="button"
            onClick={() => {
              if (activeIsVideo) {
                toast("Stickers apply to photo stories");
                return;
              }
              setActiveTool((t) => (t === "sticker" ? null : "sticker"));
            }}
            className="w-11 h-11 rounded-full backdrop-blur-md border flex items-center justify-center transition shrink-0 cursor-pointer"
            style={
              activeTool === "sticker"
                ? { ...palette.ctaStyle, borderColor: "transparent" }
                : {
                    backgroundColor: palette.pillBg,
                    borderColor: palette.pillBorder,
                    color: palette.pillText,
                  }
            }
            title="Stickers"
            aria-label="Stickers"
          >
            <Sticker className="w-4.5 h-4.5" />
          </button>

          <button
            type="button"
            onClick={() => {
              if (activeIsVideo) {
                toast("Text overlays apply to photo stories");
                return;
              }
              setActiveTool(null);
              setTextModalOpen(true);
            }}
            className="w-11 h-11 rounded-full backdrop-blur-md border flex items-center justify-center text-sm font-extrabold tracking-tight transition shrink-0 cursor-pointer"
            style={
              textModalOpen || currentEdit.texts.length > 0
                ? { ...palette.ctaStyle, borderColor: "transparent" }
                : {
                    backgroundColor: palette.pillBg,
                    borderColor: palette.pillBorder,
                    color: palette.pillText,
                  }
            }
            title="Add Text (Aa)"
            aria-label="Add Text"
          >
            Aa
          </button>

          <button
            type="button"
            onClick={() => {
              if (activeIsVideo) {
                toast("Drawing applies to photo stories");
                return;
              }
              setActiveTool((t) => (t === "draw" ? null : "draw"));
            }}
            className="w-11 h-11 rounded-full backdrop-blur-md border flex items-center justify-center transition shrink-0 cursor-pointer"
            style={
              activeTool === "draw" || currentEdit.strokes.length > 0
                ? { ...palette.ctaStyle, borderColor: "transparent" }
                : {
                    backgroundColor: palette.pillBg,
                    borderColor: palette.pillBorder,
                    color: palette.pillText,
                  }
            }
            title="Draw"
            aria-label="Draw"
          >
            <Pencil className="w-4.5 h-4.5" />
          </button>
        </div>
      </div>

      {/* FLOATING SUB-TOOLS BAR (Draw / Grade / Resizable Crop Controls / Stickers) */}
      <AnimatePresence>
        {activeTool === "draw" && !activeIsVideo && (
          <motion.div
            initial={{ opacity: 0, y: -8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            className="relative z-40 mx-auto mt-1 px-3 py-2 rounded-full backdrop-blur-xl border flex items-center gap-2 shadow-xl max-w-[95vw] overflow-x-auto no-scrollbar"
            style={{
              backgroundColor: palette.surfaceBg,
              borderColor: palette.surfaceBorder,
              color: palette.surfaceText,
            }}
          >
            {palette.drawColors.map((c) => (
              <button
                key={c}
                type="button"
                onClick={() => setDrawColor(c)}
                className={`w-6 h-6 rounded-full border-2 shrink-0 transition cursor-pointer ${
                  drawColor === c ? "scale-115" : "opacity-85"
                }`}
                style={{
                  backgroundColor: c,
                  borderColor: drawColor === c ? palette.accentHex : palette.surfaceBorder,
                }}
                aria-label={`Color ${c}`}
              />
            ))}
            <div className="w-px h-5 opacity-25 bg-current mx-0.5 shrink-0" />
            <button
              type="button"
              onClick={() =>
                updateCurrentEdit((prev) => ({ ...prev, strokes: prev.strokes.slice(0, -1) }))
              }
              className="p-1.5 rounded-full hover:opacity-80 shrink-0 cursor-pointer"
              title="Undo stroke"
            >
              <Undo2 className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => updateCurrentEdit((prev) => ({ ...prev, strokes: [] }))}
              className="p-1.5 rounded-full hover:opacity-80 shrink-0 cursor-pointer"
              title="Clear drawing"
            >
              <Eraser className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => setActiveTool(null)}
              className="px-3 py-1 rounded-full text-xs font-extrabold shrink-0 cursor-pointer"
              style={palette.ctaStyle}
            >
              Done
            </button>
          </motion.div>
        )}

        {activeTool === "grade" && !activeIsVideo && (
          <motion.div
            initial={{ opacity: 0, y: -8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            className="relative z-40 mx-auto mt-1 px-3 py-2 rounded-full backdrop-blur-xl border flex items-center gap-1.5 shadow-xl max-w-[95vw] overflow-x-auto no-scrollbar"
            style={{
              backgroundColor: palette.surfaceBg,
              borderColor: palette.surfaceBorder,
              color: palette.surfaceText,
            }}
          >
            {(
              [
                { id: "none", label: "Natural" },
                { id: "theme", label: palette.themeGradeLabel },
                { id: "vivid", label: "Vivid" },
                { id: "mono", label: "Mono" },
              ] as const
            ).map((g) => {
              const selected = currentEdit.colorGrade === g.id;
              return (
                <button
                  key={g.id}
                  type="button"
                  onClick={() => updateCurrentEdit((prev) => ({ ...prev, colorGrade: g.id }))}
                  className="px-3 py-1.5 rounded-full text-xs font-bold whitespace-nowrap transition cursor-pointer"
                  style={
                    selected
                      ? palette.ctaStyle
                      : { color: palette.surfaceMutedText }
                  }
                >
                  {g.label}
                </button>
              );
            })}
            <button
              type="button"
              onClick={() => setActiveTool(null)}
              className="ml-1 px-3 py-1.5 rounded-full border text-xs font-bold cursor-pointer"
              style={{ borderColor: palette.surfaceBorder }}
            >
              Done
            </button>
          </motion.div>
        )}

        {activeTool === "crop" && !activeIsVideo && (
          <motion.div
            initial={{ opacity: 0, y: -8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            className="relative z-40 mx-auto mt-1 px-3 py-2 rounded-full backdrop-blur-xl border flex items-center gap-1.5 shadow-xl max-w-[95vw] overflow-x-auto no-scrollbar"
            style={{
              backgroundColor: palette.surfaceBg,
              borderColor: palette.surfaceBorder,
              color: palette.surfaceText,
            }}
          >
            <button
              type="button"
              onClick={handleRotate}
              className="px-3 py-1.5 rounded-full border text-xs font-semibold flex items-center gap-1.5 shrink-0 cursor-pointer"
              style={{ borderColor: palette.surfaceBorder }}
            >
              <RotateCw className="w-3.5 h-3.5" />
              <span>Rotate</span>
            </button>
            {(["free", "9:16", "4:5", "1:1", "full"] as const).map((ratio) => {
              const selected = currentEdit.cropPreset === ratio;
              return (
                <button
                  key={ratio}
                  type="button"
                  onClick={() => handleCropPreset(ratio)}
                  className="px-2.5 py-1.5 rounded-full text-xs font-bold capitalize shrink-0 transition cursor-pointer"
                  style={
                    selected
                      ? palette.ctaStyle
                      : { color: palette.surfaceMutedText }
                  }
                >
                  {ratio}
                </button>
              );
            })}
            <button
              type="button"
              onClick={() =>
                updateCurrentEdit((prev) => ({
                  ...prev,
                  cropBox: DEFAULT_CROP_BOX,
                  cropPreset: "free",
                  rotation: 0,
                }))
              }
              className="p-1.5 rounded-full hover:opacity-80 shrink-0 cursor-pointer"
              title="Reset crop"
            >
              <RotateCcw className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setActiveTool(null)}
              className="px-3 py-1.5 rounded-full text-xs font-extrabold shrink-0 cursor-pointer"
              style={palette.ctaStyle}
            >
              Apply
            </button>
          </motion.div>
        )}

        {activeTool === "sticker" && !activeIsVideo && (
          <motion.div
            initial={{ opacity: 0, y: -8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            className="relative z-40 mx-auto mt-1 w-[calc(100%-24px)] max-w-sm p-3.5 rounded-2xl backdrop-blur-2xl border shadow-2xl"
            style={{
              backgroundColor: palette.surfaceBg,
              borderColor: palette.surfaceBorder,
              color: palette.surfaceText,
            }}
          >
            <div className="flex items-center justify-between mb-2">
              <span className="text-xs font-bold">Tap to place sticker</span>
              <button
                type="button"
                onClick={() => setActiveTool(null)}
                className="text-xs font-semibold cursor-pointer"
                style={{ color: palette.surfaceMutedText }}
              >
                Close
              </button>
            </div>
            <div className="grid grid-cols-8 gap-1.5">
              {STORY_STICKERS.map((emoji) => (
                <button
                  key={emoji}
                  type="button"
                  onClick={() => handleAddSticker(emoji)}
                  className="h-9 rounded-xl hover:bg-white/10 active:scale-90 flex items-center justify-center text-xl transition cursor-pointer"
                >
                  {emoji}
                </button>
              ))}
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* CENTRAL CREATIVE CANVAS STAGE */}
      <div className="relative flex-1 min-h-0 flex flex-col items-center justify-center px-3 sm:px-6 py-2 overflow-hidden">
        {activeUrl && activeTool === "crop" && !activeIsVideo ? (
          /* INTERACTIVE RESIZABLE CROP STAGE */
          <div className="relative w-full h-full flex items-center justify-center overflow-hidden">
            <div
              ref={cropStageRef}
              onPointerMove={moveCropDrag}
              onPointerUp={endCropDrag}
              onPointerCancel={endCropDrag}
              style={{ aspectRatio: String(rotRatio) }}
              className="relative max-w-full max-h-full select-none touch-none overflow-hidden rounded-xl shadow-2xl bg-black"
            >
              <img
                src={rotatedPreviewUrl || activeUrl}
                alt="Crop story"
                draggable={false}
                style={{ filter: activeGradeFilter }}
                className="w-full h-full object-contain pointer-events-none select-none"
              />

              {/* Resizable Crop Rectangle Overlay */}
              <div
                onPointerDown={(e) => startCropDrag("move", e)}
                style={{
                  left: `${cb.x * 100}%`,
                  top: `${cb.y * 100}%`,
                  width: `${cb.w * 100}%`,
                  height: `${cb.h * 100}%`,
                  boxShadow: "0 0 0 9999px rgba(0, 0, 0, 0.64)",
                  borderColor: palette.cropHandleColor,
                }}
                className="absolute border-2 cursor-move touch-none"
              >
                {/* Rule-of-thirds guide grid */}
                <div className="absolute inset-0 pointer-events-none grid grid-cols-3 grid-rows-3">
                  {Array.from({ length: 9 }).map((_, idx) => (
                    <div key={idx} className="border border-white/25" />
                  ))}
                </div>

                {/* 4 Corner + 4 Edge Resize Handles */}
                {(
                  [
                    { h: "nw" as CropDragHandle, pos: "-top-2.5 -left-2.5 cursor-nwse-resize" },
                    { h: "ne" as CropDragHandle, pos: "-top-2.5 -right-2.5 cursor-nesw-resize" },
                    { h: "sw" as CropDragHandle, pos: "-bottom-2.5 -left-2.5 cursor-nesw-resize" },
                    { h: "se" as CropDragHandle, pos: "-bottom-2.5 -right-2.5 cursor-nwse-resize" },
                    { h: "n" as CropDragHandle, pos: "-top-2.5 left-1/2 -translate-x-1/2 cursor-ns-resize" },
                    { h: "s" as CropDragHandle, pos: "-bottom-2.5 left-1/2 -translate-x-1/2 cursor-ns-resize" },
                    { h: "w" as CropDragHandle, pos: "top-1/2 -left-2.5 -translate-y-1/2 cursor-ew-resize" },
                    { h: "e" as CropDragHandle, pos: "top-1/2 -right-2.5 -translate-y-1/2 cursor-ew-resize" },
                  ] as const
                ).map((item) => (
                  <div
                    key={item.h}
                    onPointerDown={(e) => startCropDrag(item.h, e)}
                    aria-label={`Resize crop ${item.h}`}
                    className={`absolute w-8 h-8 flex items-center justify-center touch-none ${item.pos}`}
                  >
                    <span
                      className="w-3.5 h-3.5 rounded-full border-2 border-white shadow-md"
                      style={{ backgroundColor: palette.cropHandleColor }}
                    />
                  </div>
                ))}
              </div>
            </div>
          </div>
        ) : activeUrl ? (
          /* WYSIWYG CROPPED + GRADED + DRAWN PREVIEW STAGE */
          <div className="relative w-full h-full flex items-center justify-center overflow-hidden">
            <div
              ref={stageRef}
              onPointerDown={handleStagePointerDown}
              onPointerMove={handleStagePointerMove}
              onPointerUp={handleStagePointerUp}
              onPointerCancel={handleStagePointerUp}
              style={
                !activeIsVideo
                  ? { aspectRatio: String(croppedAspect) }
                  : undefined
              }
              className={`relative max-w-full max-h-full flex items-center justify-center overflow-hidden rounded-2xl bg-black shadow-2xl ${
                activeIsVideo ? "w-full h-full" : "h-full"
              } ${activeTool === "draw" ? "touch-none cursor-crosshair" : ""}`}
            >
              {activeIsVideo ? (
                <video
                  src={activeUrl}
                  controls
                  autoPlay
                  loop
                  playsInline
                  className="max-w-full max-h-full object-contain rounded-xl"
                />
              ) : (
                <img
                  src={rotatedPreviewUrl || activeUrl}
                  alt="Story preview"
                  draggable={false}
                  style={{
                    width: `${(1 / cb.w) * 100}%`,
                    height: `${(1 / cb.h) * 100}%`,
                    maxWidth: "none",
                    maxHeight: "none",
                    left: `${-(cb.x / cb.w) * 100}%`,
                    top: `${-(cb.y / cb.h) * 100}%`,
                    filter: activeGradeFilter,
                  }}
                  className="absolute pointer-events-none select-none object-fill"
                />
              )}

              {/* Freehand drawing canvas overlay */}
              {!activeIsVideo && (
                <canvas
                  ref={drawCanvasRef}
                  className="absolute inset-0 w-full h-full pointer-events-none z-10"
                />
              )}

              {/* Sticker overlays (draggable + removable) */}
              {!activeIsVideo &&
                currentEdit.stickers.map((st) => (
                  <div
                    key={st.id}
                    onPointerDown={(e) => {
                      if (activeTool === "draw") return;
                      e.stopPropagation();
                      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
                      dragOverlayRef.current = { type: "sticker", id: st.id };
                    }}
                    onDoubleClick={() =>
                      updateCurrentEdit((prev) => ({
                        ...prev,
                        stickers: prev.stickers.filter((x) => x.id !== st.id),
                      }))
                    }
                    style={{ left: `${st.x * 100}%`, top: `${st.y * 100}%` }}
                    className="absolute -translate-x-1/2 -translate-y-1/2 z-20 cursor-grab active:cursor-grabbing group"
                    title="Drag to move · Double tap to remove"
                  >
                    <span className="text-4xl sm:text-5xl drop-shadow-xl select-none">{st.emoji}</span>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        updateCurrentEdit((prev) => ({
                          ...prev,
                          stickers: prev.stickers.filter((x) => x.id !== st.id),
                        }));
                      }}
                      className="opacity-0 group-hover:opacity-100 absolute -top-2 -right-2 w-5 h-5 rounded-full bg-black/80 text-white text-[10px] flex items-center justify-center transition"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </div>
                ))}

              {/* Text overlays (draggable + removable) */}
              {!activeIsVideo &&
                currentEdit.texts.map((txt) => (
                  <div
                    key={txt.id}
                    onPointerDown={(e) => {
                      if (activeTool === "draw") return;
                      e.stopPropagation();
                      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
                      dragOverlayRef.current = { type: "text", id: txt.id };
                    }}
                    style={{ left: `${txt.x * 100}%`, top: `${txt.y * 100}%`, color: txt.color }}
                    className={`absolute -translate-x-1/2 -translate-y-1/2 z-20 cursor-grab active:cursor-grabbing font-extrabold text-lg sm:text-2xl whitespace-nowrap max-w-[90%] truncate group ${
                      txt.bgMode === "solid"
                        ? "px-4 py-1.5 rounded-full bg-black/85 shadow-xl"
                        : txt.bgMode === "pill"
                        ? "px-4 py-1.5 rounded-full bg-black/55 backdrop-blur-md shadow-lg"
                        : "drop-shadow-[0_2px_10px_rgba(0,0,0,0.85)]"
                    }`}
                    title="Drag to move"
                  >
                    {txt.text}
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        updateCurrentEdit((prev) => ({
                          ...prev,
                          texts: prev.texts.filter((x) => x.id !== txt.id),
                        }));
                      }}
                      className="opacity-0 group-hover:opacity-100 ml-2 inline-flex w-5 h-5 rounded-full bg-black/80 text-white items-center justify-center align-middle"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </div>
                ))}
            </div>
          </div>
        ) : null}

        {/* Attached Music Badge */}
        {attachedMusic && (
          <div
            className="mt-2 px-3.5 py-1.5 rounded-full backdrop-blur-xl border flex items-center gap-2 text-xs max-w-xs shadow-lg"
            style={{
              backgroundColor: palette.pillBg,
              borderColor: palette.pillBorder,
              color: palette.pillText,
            }}
          >
            <Music2 className="w-3.5 h-3.5 shrink-0" style={{ color: palette.accentHex }} />
            <span className="truncate font-semibold">
              {attachedMusic.title} · {attachedMusic.artist}
            </span>
            <button
              type="button"
              onClick={() => setAttachedMusic(null)}
              className="opacity-70 hover:opacity-100 shrink-0 cursor-pointer"
              aria-label="Remove music"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* Multi-photo filmstrip switcher */}
        {files.length > 1 && (
          <div className="mt-2 flex items-center gap-2 overflow-x-auto max-w-full px-2 py-1 no-scrollbar">
            {files.map((f, idx) => (
              <div key={idx} className="relative shrink-0">
                <button
                  type="button"
                  onClick={() => setActiveIdx(idx)}
                  className={`w-11 h-11 rounded-xl overflow-hidden border-2 transition cursor-pointer ${
                    activeIdx === idx ? "scale-105" : "opacity-70"
                  }`}
                  style={{
                    borderColor: activeIdx === idx ? palette.accentHex : palette.surfaceBorder,
                  }}
                >
                  {isVideoFile(f) ? (
                    <div className="w-full h-full bg-zinc-900 flex items-center justify-center">
                      <Video className="w-4 h-4" style={{ color: palette.accentHex }} />
                    </div>
                  ) : (
                    <img src={fileUrls[idx]} alt="" className="w-full h-full object-cover" />
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const nextFiles = files.filter((_, k) => k !== idx);
                    setFiles(nextFiles);
                    if (activeIdx >= nextFiles.length) setActiveIdx(Math.max(0, nextFiles.length - 1));
                  }}
                  className="absolute -top-1.5 -right-1.5 w-4 h-4 rounded-full bg-black border border-white/25 text-white flex items-center justify-center cursor-pointer"
                >
                  <X className="w-2.5 h-2.5" />
                </button>
              </div>
            ))}
            <label
              className="w-11 h-11 rounded-xl border border-dashed flex items-center justify-center cursor-pointer shrink-0"
              style={{
                backgroundColor: palette.pillBg,
                borderColor: palette.pillBorder,
                color: palette.pillText,
              }}
            >
              <Plus className="w-4 h-4" />
              <input
                type="file"
                hidden
                multiple
                accept="image/*"
                onChange={(e) => {
                  const extra = Array.from(e.target.files ?? []);
                  if (extra.length > 0) setFiles((prev) => [...prev, ...extra]);
                }}
              />
            </label>
          </div>
        )}
      </div>

      {/* BOTTOM BAR (Caption Pill + Single Flick Audience Control + Theme-Graded Publish Button) */}
      <div
        className="relative z-40 px-3 sm:px-5 pt-2 pb-3 space-y-2.5"
        style={{
          ...palette.bottomScrimStyle,
          paddingBottom: "max(0.9rem, env(safe-area-inset-bottom))",
        }}
      >
        {/* Quick Caption Emoji Bar */}
        <AnimatePresence>
          {showCaptionEmoji && (
            <motion.div
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 6 }}
              className="mx-auto max-w-xl px-3 py-1.5 rounded-2xl border flex items-center justify-between gap-1 shadow-xl overflow-x-auto no-scrollbar backdrop-blur-xl"
              style={{
                backgroundColor: palette.surfaceBg,
                borderColor: palette.surfaceBorder,
                color: palette.surfaceText,
              }}
            >
              {CAPTION_EMOJIS.map((em) => (
                <button
                  key={em}
                  type="button"
                  onClick={() => {
                    setActiveCaptionValue(`${activeCaptionValue}${em}`.slice(0, 220));
                    setShowCaptionEmoji(false);
                  }}
                  className="w-8 h-8 rounded-lg hover:bg-white/10 flex items-center justify-center text-lg shrink-0 cursor-pointer"
                >
                  {em}
                </button>
              ))}
            </motion.div>
          )}
        </AnimatePresence>

        {/* Translucent Caption Input Bar */}
        <div
          className="max-w-xl mx-auto h-12 rounded-full backdrop-blur-xl border px-3 flex items-center gap-2 shadow-xl"
          style={{
            backgroundColor: palette.pillBg,
            borderColor: palette.pillBorder,
            color: palette.pillText,
          }}
        >
          <button
            type="button"
            onClick={() => {
              setShowMentionSheet(false);
              setShowCaptionEmoji((v) => !v);
            }}
            className="w-9 h-9 rounded-full flex items-center justify-center transition shrink-0 cursor-pointer"
            style={{
              color: showCaptionEmoji ? palette.accentHex : palette.surfaceMutedText,
            }}
            aria-label="Insert emoji"
          >
            <Smile className="w-5 h-5" />
          </button>

          <input
            ref={captionInputRef}
            type="text"
            value={activeCaptionValue}
            onChange={(e) => {
              const v = e.target.value;
              setActiveCaptionValue(v);
              if (v.endsWith("@")) {
                setShowCaptionEmoji(false);
                setShowMentionSheet(true);
              }
            }}
            placeholder="Write a story caption..."
            maxLength={220}
            className="flex-1 min-w-0 bg-transparent text-sm focus:outline-none select-text"
            style={{ color: palette.pillText }}
          />

          <button
            type="button"
            onClick={() => {
              setShowCaptionEmoji(false);
              setShowMentionSheet((v) => !v);
            }}
            className="w-9 h-9 rounded-full flex items-center justify-center transition shrink-0 cursor-pointer"
            style={{
              color: showMentionSheet ? palette.accentHex : palette.surfaceMutedText,
            }}
            aria-label="Mention someone"
            title="Tag a friend (@)"
          >
            <AtSign className="w-5 h-5" />
          </button>
        </div>

        {/* Single Flick Audience Button + Theme-Graded Publish Button */}
        <div className="max-w-xl mx-auto flex items-center justify-between gap-3 pt-0.5">
          <button
            type="button"
            onClick={() => {
              setPrivacySearch("");
              setAudienceSheetOpen(true);
            }}
            className="h-11 px-4 rounded-full backdrop-blur-xl border text-xs font-semibold flex items-center gap-2 shrink-0 transition cursor-pointer whitespace-nowrap"
            style={{
              backgroundColor: palette.pillBg,
              borderColor:
                audienceMode === "exclude" && excludedIds.length > 0
                  ? palette.accentHex
                  : palette.pillBorder,
              color: palette.pillText,
            }}
          >
            {audienceMode === "exclude" && excludedIds.length > 0 ? (
              <EyeOff className="w-4 h-4 shrink-0" style={{ color: palette.accentHex }} />
            ) : (
              <Eye className="w-4 h-4 shrink-0" style={{ color: palette.accentHex }} />
            )}
            <span>Audience · {audienceLabel}</span>
          </button>

          <button
            type="button"
            onClick={submit}
            disabled={busy || files.length === 0}
            className="h-12 px-5 rounded-full active:scale-95 text-xs sm:text-sm font-extrabold flex items-center justify-center gap-2 shrink-0 transition disabled:opacity-50 cursor-pointer whitespace-nowrap"
            style={palette.ctaStyle}
            aria-label="Share Story"
          >
            {busy ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>Posting...</span>
              </>
            ) : (
              <>
                <Send className="w-4 h-4 stroke-[2.4]" />
                <span>Share Story</span>
              </>
            )}
          </button>
        </div>
      </div>

      {/* TEXT OVERLAY MODAL ("Aa") */}
      <AnimatePresence>
        {textModalOpen && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-[9970] bg-black/80 backdrop-blur-xl flex flex-col items-center justify-center p-5"
          >
            <form onSubmit={handleAddTextOverlay} className="w-full max-w-md space-y-5 text-white">
              <div className="flex items-center justify-between">
                <button
                  type="button"
                  onClick={() =>
                    setNewTextBg((b) => (b === "none" ? "pill" : b === "pill" ? "solid" : "none"))
                  }
                  className="px-4 py-2 rounded-full bg-white/15 border border-white/20 text-xs font-bold cursor-pointer"
                >
                  Style: {newTextBg === "none" ? "Classic" : newTextBg === "pill" ? "Frosted" : "Solid"}
                </button>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setTextModalOpen(false)}
                    className="px-3.5 py-2 rounded-full bg-white/10 text-xs font-semibold cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="px-4 py-2 rounded-full text-xs font-extrabold cursor-pointer"
                    style={palette.ctaStyle}
                  >
                    Done
                  </button>
                </div>
              </div>

              <input
                autoFocus
                type="text"
                value={newTextValue}
                onChange={(e) => setNewTextValue(e.target.value)}
                placeholder="Type something..."
                maxLength={80}
                style={{ color: newTextColor }}
                className="w-full text-center text-2xl font-extrabold bg-transparent border-b border-white/25 pb-3 focus:outline-none placeholder:text-white/40"
              />

              <div className="flex items-center justify-center gap-2.5 flex-wrap">
                {palette.drawColors.map((c) => (
                  <button
                    key={c}
                    type="button"
                    onClick={() => setNewTextColor(c)}
                    className={`w-7 h-7 rounded-full border-2 transition cursor-pointer ${
                      newTextColor === c ? "scale-115" : "border-white/30"
                    }`}
                    style={{
                      backgroundColor: c,
                      borderColor: newTextColor === c ? palette.accentHex : undefined,
                    }}
                  />
                ))}
              </div>
            </form>
          </motion.div>
        )}
      </AnimatePresence>

      {/* MUSIC PICKER SHEET */}
      <AnimatePresence>
        {activeTool === "music" && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => setActiveTool(null)}
            className="fixed inset-0 z-[9970] bg-black/60 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
          >
            <motion.div
              initial={{ opacity: 0, y: 24 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 24 }}
              onClick={(e) => e.stopPropagation()}
              className="w-full sm:max-w-lg max-h-[80dvh] rounded-t-3xl sm:rounded-3xl backdrop-blur-2xl border p-4 sm:p-5 flex flex-col gap-3 shadow-2xl"
              style={{
                backgroundColor: palette.surfaceBg,
                borderColor: palette.surfaceBorder,
                color: palette.surfaceText,
                paddingBottom: "max(1rem, env(safe-area-inset-bottom))",
              }}
            >
              <div className="flex items-center justify-between gap-3">
                <h2 className="text-base font-bold flex items-center gap-2">
                  <Music2 className="w-4.5 h-4.5" style={{ color: palette.accentHex }} />
                  <span>Attach Music to Story</span>
                </h2>
                <button
                  type="button"
                  onClick={() => setActiveTool(null)}
                  className="w-9 h-9 rounded-full flex items-center justify-center border cursor-pointer"
                  style={{ borderColor: palette.surfaceBorder }}
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="relative">
                <Search
                  className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2"
                  style={{ color: palette.surfaceMutedText }}
                />
                <input
                  type="text"
                  value={musicQuery}
                  onChange={(e) => setMusicQuery(e.target.value)}
                  placeholder="Search songs or artists on Flick Music..."
                  className="w-full h-11 pl-10 pr-4 rounded-full border text-sm focus:outline-none bg-black/15"
                  style={{
                    borderColor: palette.surfaceBorder,
                    color: palette.surfaceText,
                  }}
                />
              </div>

              <div className="flex-1 overflow-y-auto space-y-1.5 pr-1">
                {musicLoading ? (
                  <div
                    className="py-10 flex items-center justify-center text-xs gap-2"
                    style={{ color: palette.surfaceMutedText }}
                  >
                    <Loader2 className="w-4 h-4 animate-spin" /> Loading tracks...
                  </div>
                ) : musicResults.length === 0 ? (
                  <p className="py-10 text-center text-xs" style={{ color: palette.surfaceMutedText }}>
                    No tracks found
                  </p>
                ) : (
                  musicResults.map((track) => {
                    const playingPreview = previewTrackId === track.id;
                    return (
                      <div
                        key={track.id}
                        className="flex items-center gap-3 p-2 rounded-2xl hover:bg-black/10 transition"
                      >
                        <button
                          type="button"
                          onClick={() => toggleMusicPreview(track)}
                          className="relative w-11 h-11 rounded-xl overflow-hidden bg-black/20 shrink-0 cursor-pointer"
                          title="Preview track"
                        >
                          {track.artworkSmallUrl || track.artworkUrl ? (
                            <img
                              src={track.artworkSmallUrl || track.artworkUrl || ""}
                              alt={track.title}
                              className="w-full h-full object-cover"
                            />
                          ) : (
                            <div className="w-full h-full grid place-items-center">
                              <Music2 className="w-4 h-4 opacity-60" />
                            </div>
                          )}
                          <div className="absolute inset-0 bg-black/35 flex items-center justify-center">
                            {playingPreview ? (
                              <Pause className="w-4 h-4 text-white fill-current" />
                            ) : (
                              <Play className="w-4 h-4 text-white fill-current ml-0.5" />
                            )}
                          </div>
                        </button>

                        <button
                          type="button"
                          onClick={() => selectStoryMusic(track)}
                          className="flex-1 min-w-0 text-left cursor-pointer"
                        >
                          <p className="text-sm font-semibold truncate">{track.title}</p>
                          <p className="text-xs truncate" style={{ color: palette.surfaceMutedText }}>
                            {track.artist.name}
                          </p>
                        </button>

                        <button
                          type="button"
                          onClick={() => selectStoryMusic(track)}
                          className="px-3.5 py-1.5 rounded-full text-xs font-extrabold shrink-0 cursor-pointer"
                          style={palette.ctaStyle}
                        >
                          Use
                        </button>
                      </div>
                    );
                  })
                )}
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* @MENTION FRIENDS SHEET */}
      <AnimatePresence>
        {showMentionSheet && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => setShowMentionSheet(false)}
            className="fixed inset-0 z-[9970] bg-black/60 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
          >
            <motion.div
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 20 }}
              onClick={(e) => e.stopPropagation()}
              className="w-full sm:max-w-md max-h-[70dvh] rounded-t-3xl sm:rounded-3xl backdrop-blur-2xl border p-4 sm:p-5 flex flex-col gap-3 shadow-2xl"
              style={{
                backgroundColor: palette.surfaceBg,
                borderColor: palette.surfaceBorder,
                color: palette.surfaceText,
                paddingBottom: "max(1rem, env(safe-area-inset-bottom))",
              }}
            >
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-bold flex items-center gap-1.5">
                  <AtSign className="w-4 h-4" style={{ color: palette.accentHex }} />
                  <span>Mention Friends</span>
                </h2>
                <button
                  type="button"
                  onClick={() => setShowMentionSheet(false)}
                  className="w-8 h-8 rounded-full border flex items-center justify-center cursor-pointer"
                  style={{ borderColor: palette.surfaceBorder }}
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <input
                autoFocus
                type="text"
                value={mentionQuery}
                onChange={(e) => setMentionQuery(e.target.value)}
                placeholder="Search handle or name..."
                className="w-full h-10 px-4 rounded-full border text-xs bg-black/15 focus:outline-none"
                style={{
                  borderColor: palette.surfaceBorder,
                  color: palette.surfaceText,
                }}
              />
              <div className="flex-1 overflow-y-auto space-y-1">
                {filteredMentionProfiles.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => insertMention(p.handle)}
                    className="w-full flex items-center gap-2.5 p-2 rounded-xl hover:bg-black/10 text-left transition cursor-pointer"
                  >
                    <Avatar url={p.avatar_url} name={p.display_name || p.handle} size={34} />
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-semibold truncate">{p.display_name || p.handle}</p>
                      <p className="text-[11px] truncate" style={{ color: palette.surfaceMutedText }}>
                        @{p.handle}
                      </p>
                    </div>
                    <ChevronRight className="w-4 h-4 opacity-50 shrink-0" />
                  </button>
                ))}
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* AUDIENCE EXCLUSION MODAL (No Close Friends) */}
      <AnimatePresence>
        {audienceSheetOpen && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => setAudienceSheetOpen(false)}
            className="fixed inset-0 z-[9970] bg-black/60 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
          >
            <motion.div
              initial={{ opacity: 0, y: 24 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 24 }}
              onClick={(e) => e.stopPropagation()}
              className="w-full sm:max-w-md max-h-[78dvh] rounded-t-3xl sm:rounded-3xl backdrop-blur-2xl border p-4 sm:p-5 flex flex-col gap-3 shadow-2xl"
              style={{
                backgroundColor: palette.surfaceBg,
                borderColor: palette.surfaceBorder,
                color: palette.surfaceText,
                paddingBottom: "max(1rem, env(safe-area-inset-bottom))",
              }}
            >
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h2 className="text-base font-bold">Story Audience</h2>
                  <p className="text-[11px]" style={{ color: palette.surfaceMutedText }}>
                    {excludedIds.length === 0
                      ? "Visible to everyone on Flick"
                      : `Hidden from ${excludedIds.length} selected ${excludedIds.length === 1 ? "person" : "people"}`}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  {excludedIds.length > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        setExcludedIds([]);
                        setAudienceMode("all");
                      }}
                      className="px-3 py-1.5 rounded-full border text-xs font-semibold cursor-pointer"
                      style={{ borderColor: palette.surfaceBorder }}
                    >
                      Allow All
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setAudienceSheetOpen(false)}
                    className="px-4 py-1.5 rounded-full text-xs font-extrabold cursor-pointer"
                    style={palette.ctaStyle}
                  >
                    Done
                  </button>
                </div>
              </div>

              <input
                type="text"
                value={privacySearch}
                onChange={(e) => setPrivacySearch(e.target.value)}
                placeholder="Hide story from..."
                className="w-full h-10 px-4 rounded-full border text-xs bg-black/15 focus:outline-none"
                style={{
                  borderColor: palette.surfaceBorder,
                  color: palette.surfaceText,
                }}
              />

              <div className="flex-1 overflow-y-auto space-y-1">
                {filteredPrivacyProfiles.map((p) => {
                  const isExcluded = excludedIds.includes(p.id);
                  return (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => {
                        setExcludedIds((prev) => {
                          const next = prev.includes(p.id)
                            ? prev.filter((id) => id !== p.id)
                            : [...prev, p.id];
                          setAudienceMode(next.length > 0 ? "exclude" : "all");
                          return next;
                        });
                      }}
                      className="w-full flex items-center gap-3 p-2 rounded-xl hover:bg-black/10 text-left transition cursor-pointer"
                    >
                      <Avatar url={p.avatar_url} name={p.display_name || p.handle} size={36} />
                      <div className="flex-1 min-w-0">
                        <p className="text-sm font-semibold truncate">{p.display_name || p.handle}</p>
                        <p className="text-xs truncate" style={{ color: palette.surfaceMutedText }}>
                          @{p.handle}
                        </p>
                      </div>
                      <span
                        className="w-6 h-6 rounded-full border flex items-center justify-center transition shrink-0"
                        style={
                          isExcluded
                            ? {
                                backgroundColor: "#ef4444",
                                borderColor: "#ef4444",
                                color: "#ffffff",
                              }
                            : { borderColor: palette.surfaceBorder }
                        }
                      >
                        {isExcluded && <Check className="w-3.5 h-3.5 stroke-[3]" />}
                      </span>
                    </button>
                  );
                })}
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Bottom Upload Stages Drawer */}
      <UploadProgress stages={stages} onDismiss={() => setStages([])} />
    </div>
  );

  return typeof document !== "undefined" ? createPortal(editorContent, document.body) : editorContent;
}
