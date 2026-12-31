import { useState, useEffect, useRef, type TouchEvent, type MouseEvent } from "react";
import { createPortal } from "react-dom";
import { motion, AnimatePresence } from "framer-motion";
import {
  X,
  Download,
  ZoomIn,
  ZoomOut,
  RotateCcw,
  RotateCw,
  Share2,
  SlidersHorizontal,
  Send,
  Forward,
  SunMedium,
} from "lucide-react";
import { downloadMedia } from "@/lib/downloadMedia";
import { toast } from "sonner";

interface MediaViewerModalProps {
  isOpen: boolean;
  onClose: () => void;
  mediaUrl: string | null;
  mediaType: "image" | "video" | "audio" | string;
  senderName?: string;
  timestamp?: string;
  onResendEdited?: (file: File, caption?: string) => void;
  onForward?: () => void;
}

export function MediaViewerModal({
  isOpen,
  onClose,
  mediaUrl,
  mediaType,
  senderName,
  timestamp,
  onResendEdited,
  onForward,
}: MediaViewerModalProps) {
  const [zoomLevel, setZoomLevel] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [isDownloading, setIsDownloading] = useState(false);

  // Edit & Resend state
  const [editMode, setEditMode] = useState(false);
  const [rotation, setRotation] = useState(0);
  const [brightness, setBrightness] = useState(100);
  const [contrast, setContrast] = useState(100);
  const [caption, setCaption] = useState("");
  const [exporting, setExporting] = useState(false);

  // Touch pinch / drag state
  const pinchStartDistRef = useRef<number | null>(null);
  const pinchStartZoomRef = useRef(1);
  const dragStartRef = useRef<{ x: number; y: number; panX: number; panY: number } | null>(null);
  const lastTapRef = useRef(0);

  useEffect(() => {
    if (isOpen) {
      setZoomLevel(1);
      setPan({ x: 0, y: 0 });
      setEditMode(false);
      setRotation(0);
      setBrightness(100);
      setContrast(100);
      setCaption("");
    }
  }, [isOpen, mediaUrl]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen || !mediaUrl) return null;

  const isImage = mediaType === "image";

  const clampZoom = (z: number) => Math.max(1, Math.min(5, z));

  const getTouchDist = (t1: React.Touch, t2: React.Touch) =>
    Math.hypot(t2.clientX - t1.clientX, t2.clientY - t1.clientY);

  const handleTouchStart = (e: TouchEvent<HTMLDivElement>) => {
    if (!isImage) return;
    if (e.touches.length === 2) {
      pinchStartDistRef.current = getTouchDist(e.touches[0], e.touches[1]);
      pinchStartZoomRef.current = zoomLevel;
      dragStartRef.current = null;
    } else if (e.touches.length === 1) {
      const now = Date.now();
      if (now - lastTapRef.current < 280) {
        // Double-tap toggles 2.5x zoom / reset
        if (zoomLevel > 1.2) {
          setZoomLevel(1);
          setPan({ x: 0, y: 0 });
        } else {
          setZoomLevel(2.5);
        }
        lastTapRef.current = 0;
        return;
      }
      lastTapRef.current = now;
      if (zoomLevel > 1) {
        dragStartRef.current = {
          x: e.touches[0].clientX,
          y: e.touches[0].clientY,
          panX: pan.x,
          panY: pan.y,
        };
      }
    }
  };

  const handleTouchMove = (e: TouchEvent<HTMLDivElement>) => {
    if (!isImage) return;
    if (e.touches.length === 2 && pinchStartDistRef.current) {
      const dist = getTouchDist(e.touches[0], e.touches[1]);
      const next = clampZoom(pinchStartZoomRef.current * (dist / pinchStartDistRef.current));
      setZoomLevel(next);
      if (next <= 1.02) setPan({ x: 0, y: 0 });
    } else if (e.touches.length === 1 && dragStartRef.current && zoomLevel > 1) {
      const dx = e.touches[0].clientX - dragStartRef.current.x;
      const dy = e.touches[0].clientY - dragStartRef.current.y;
      setPan({
        x: dragStartRef.current.panX + dx,
        y: dragStartRef.current.panY + dy,
      });
    }
  };

  const handleTouchEnd = () => {
    pinchStartDistRef.current = null;
    dragStartRef.current = null;
  };

  const handleMouseDown = (e: MouseEvent<HTMLDivElement>) => {
    if (!isImage || zoomLevel <= 1) return;
    e.preventDefault();
    dragStartRef.current = {
      x: e.clientX,
      y: e.clientY,
      panX: pan.x,
      panY: pan.y,
    };
  };

  const handleMouseMove = (e: MouseEvent<HTMLDivElement>) => {
    if (!dragStartRef.current || zoomLevel <= 1) return;
    setPan({
      x: dragStartRef.current.panX + (e.clientX - dragStartRef.current.x),
      y: dragStartRef.current.panY + (e.clientY - dragStartRef.current.y),
    });
  };

  const handleMouseUp = () => {
    dragStartRef.current = null;
  };

  const handleDownload = async () => {
    if (isDownloading) return;
    setIsDownloading(true);
    try {
      await downloadMedia(mediaUrl, `flick-${Date.now()}`, mediaType);
    } finally {
      setIsDownloading(false);
    }
  };

  const handleShare = async () => {
    if (navigator.share) {
      try {
        await navigator.share({
          title: `Flick from ${senderName || "Friend"}`,
          url: mediaUrl,
        });
      } catch {
        /* user cancelled */
      }
    } else {
      await navigator.clipboard.writeText(mediaUrl);
      toast.success("Media link copied to clipboard!");
    }
  };

  const handleResendEdited = async () => {
    if (!onResendEdited || !isImage || exporting) return;
    setExporting(true);
    try {
      const img = new Image();
      img.crossOrigin = "anonymous";
      await new Promise<void>((resolve, reject) => {
        img.onload = () => resolve();
        img.onerror = () => reject(new Error("Could not load image for editing"));
        img.src = mediaUrl;
      });

      const rad = (rotation * Math.PI) / 180;
      const isRightAngle = rotation % 180 !== 0;
      const canvas = document.createElement("canvas");
      canvas.width = isRightAngle ? img.naturalHeight : img.naturalWidth;
      canvas.height = isRightAngle ? img.naturalWidth : img.naturalHeight;
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("Canvas unavailable");

      ctx.filter = `brightness(${brightness}%) contrast(${contrast}%)`;
      ctx.translate(canvas.width / 2, canvas.height / 2);
      ctx.rotate(rad);
      ctx.drawImage(img, -img.naturalWidth / 2, -img.naturalHeight / 2);

      const blob = await new Promise<Blob | null>((res) => canvas.toBlob(res, "image/jpeg", 0.92));
      if (!blob) throw new Error("Export failed");
      const file = new File([blob], `flick-edited-${Date.now()}.jpg`, { type: "image/jpeg" });
      onResendEdited(file, caption.trim() || undefined);
      onClose();
    } catch {
      toast.error("Could not edit image (cross-origin media)");
    } finally {
      setExporting(false);
    }
  };

  if (typeof document === "undefined") return null;
  return createPortal(
    <AnimatePresence>
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        className="fixed inset-0 z-[1200] bg-black/95 backdrop-blur-2xl flex flex-col justify-between select-none touch-none"
        onClick={onClose}
      >
        {/* Top Control Bar */}
        <header
          className="relative z-10 flex items-center justify-between px-4 sm:px-5 py-3.5 bg-gradient-to-b from-black/85 to-transparent gap-2"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              type="button"
              onClick={onClose}
              className="p-2 rounded-full bg-white/10 hover:bg-white/20 text-white transition active:scale-95 shrink-0"
              aria-label="Close"
            >
              <X className="w-5 h-5" />
            </button>
            <div className="min-w-0">
              <div className="text-white text-sm font-bold tracking-tight truncate">
                {senderName ? `${senderName}'s Flick` : "Flick Media"}
              </div>
              {timestamp && (
                <div className="text-zinc-400 text-[11px] truncate">
                  {new Date(timestamp).toLocaleString([], {
                    month: "short",
                    day: "numeric",
                    hour: "2-digit",
                    minute: "2-digit",
                  })}
                </div>
              )}
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {isImage && (
              <>
                <button
                  type="button"
                  onClick={() => setZoomLevel((z) => clampZoom(z + 0.75))}
                  className="p-2 rounded-full bg-white/10 hover:bg-white/20 text-white transition active:scale-95"
                  title="Zoom In"
                >
                  <ZoomIn className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const next = clampZoom(zoomLevel - 0.75);
                    setZoomLevel(next);
                    if (next <= 1.02) setPan({ x: 0, y: 0 });
                  }}
                  className="p-2 rounded-full bg-white/10 hover:bg-white/20 text-white transition active:scale-95"
                  title="Zoom Out"
                >
                  <ZoomOut className="w-4 h-4" />
                </button>
                {onResendEdited && (
                  <button
                    type="button"
                    onClick={() => {
                      setEditMode((v) => !v);
                      setZoomLevel(1);
                      setPan({ x: 0, y: 0 });
                    }}
                    className={`p-2 rounded-full transition active:scale-95 ${
                      editMode ? "bg-snap text-black" : "bg-white/10 hover:bg-white/20 text-white"
                    }`}
                    title="Edit & Resend"
                  >
                    <SlidersHorizontal className="w-4 h-4" />
                  </button>
                )}
              </>
            )}

            {onForward && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onForward();
                }}
                className="p-2 rounded-full bg-white/10 hover:bg-white/20 text-white transition active:scale-95"
                title="Forward"
              >
                <Forward className="w-4 h-4" />
              </button>
            )}

            <button
              type="button"
              onClick={handleShare}
              className="p-2 rounded-full bg-white/10 hover:bg-white/20 text-white transition active:scale-95"
              title="Share"
            >
              <Share2 className="w-4 h-4" />
            </button>

            <button
              type="button"
              onClick={handleDownload}
              disabled={isDownloading}
              className="flex items-center gap-1.5 px-3 py-2 rounded-full bg-snap text-black font-bold text-xs tracking-wide shadow-lg hover:opacity-90 active:scale-95 transition"
              title="Download"
            >
              <Download className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">{isDownloading ? "Saving…" : "Save"}</span>
            </button>
          </div>
        </header>

        {/* Center Media Stage */}
        <div
          className="flex-1 flex items-center justify-center p-3 overflow-hidden relative"
          onTouchStart={handleTouchStart}
          onTouchMove={handleTouchMove}
          onTouchEnd={handleTouchEnd}
          onMouseDown={handleMouseDown}
          onMouseMove={handleMouseMove}
          onMouseUp={handleMouseUp}
          onMouseLeave={handleMouseUp}
          onClick={(e) => {
            if (e.target === e.currentTarget && zoomLevel <= 1.05 && !editMode) onClose();
          }}
        >
          {mediaType === "video" ? (
            <video
              src={mediaUrl}
              controls
              autoPlay
              playsInline
              className="max-h-[82vh] max-w-full rounded-2xl shadow-2xl object-contain bg-black"
              onClick={(e) => e.stopPropagation()}
            />
          ) : (
            <div
              style={{
                transform: `translate3d(${pan.x}px, ${pan.y}px, 0) scale(${zoomLevel}) rotate(${rotation}deg)`,
                filter: `brightness(${brightness}%) contrast(${contrast}%)`,
                cursor: zoomLevel > 1 ? "grab" : "default",
                transition: dragStartRef.current || pinchStartDistRef.current ? "none" : "transform 160ms ease-out",
              }}
              className="relative max-h-[78vh] max-w-full flex items-center justify-center will-change-transform"
              onClick={(e) => e.stopPropagation()}
            >
              <img
                src={mediaUrl}
                alt="Flick"
                className="max-h-[78vh] max-w-full object-contain rounded-2xl shadow-2xl"
                draggable={false}
              />
            </div>
          )}
        </div>

        {/* Bottom bar: Edit & Resend toolbar or hint */}
        {editMode && isImage && onResendEdited ? (
          <div
            className="relative z-10 px-4 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))] bg-[#111318]/95 border-t border-white/10 space-y-3"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-3 flex-wrap">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setRotation((r) => (r - 90 + 360) % 360)}
                  className="px-3 py-1.5 rounded-xl bg-white/10 hover:bg-white/20 text-white text-xs font-semibold flex items-center gap-1"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>-90°</span>
                </button>
                <button
                  type="button"
                  onClick={() => setRotation((r) => (r + 90) % 360)}
                  className="px-3 py-1.5 rounded-xl bg-white/10 hover:bg-white/20 text-white text-xs font-semibold flex items-center gap-1"
                >
                  <RotateCw className="w-3.5 h-3.5" />
                  <span>+90°</span>
                </button>
              </div>
              <div className="flex items-center gap-3 flex-1 min-w-[200px]">
                <SunMedium className="w-4 h-4 text-zinc-400 shrink-0" />
                <input
                  type="range"
                  min={60}
                  max={150}
                  value={brightness}
                  onChange={(e) => setBrightness(Number(e.target.value))}
                  className="flex-1 accent-snap"
                  aria-label="Brightness"
                />
                <input
                  type="range"
                  min={60}
                  max={150}
                  value={contrast}
                  onChange={(e) => setContrast(Number(e.target.value))}
                  className="flex-1 accent-snap"
                  aria-label="Contrast"
                />
              </div>
            </div>
            <div className="flex items-center gap-2">
              <input
                value={caption}
                onChange={(e) => setCaption(e.target.value)}
                placeholder="Add caption for resend…"
                className="flex-1 px-3.5 py-2.5 rounded-xl bg-white/10 border border-white/15 text-sm text-white placeholder:text-zinc-400 focus:outline-none focus:border-snap/60"
              />
              <button
                type="button"
                disabled={exporting}
                onClick={() => void handleResendEdited()}
                className="px-4 py-2.5 rounded-xl bg-snap text-black font-bold text-xs flex items-center gap-1.5 shrink-0 disabled:opacity-50"
              >
                <Send className="w-3.5 h-3.5" />
                <span>{exporting ? "Sending…" : "Resend"}</span>
              </button>
            </div>
          </div>
        ) : (
          <footer className="text-center pb-4 pt-2 text-zinc-500 text-xs">
            {isImage
              ? "Pinch or double-tap to zoom · Drag to pan · Tap Edit to rotate & resend"
              : "Tap outside or press ESC to dismiss"}
          </footer>
        )}
      </motion.div>
    </AnimatePresence>,
    document.body
  );
}
