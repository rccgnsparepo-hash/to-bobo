/**
 * Zero-AI client-side media forensics inspector for Flick.
 * Inspects the ACTUAL media content (image, MP4/MOV/WebM video, or voice note / audio):
 * - Real SHA-256 byte fingerprint
 * - Perceptual visual hash (dHash / aHash) on images & video keyframes
 * - Multi-keyframe extraction (Opening, Mid, Late) for visual reverse search
 * - MP4/MOV ISO-BMFF header creation date & embedded platform/creator origin clues
 * - Container / encoder markers (TikTok, Instagram, CapCut, YouTube, WhatsApp, etc.)
 * - Web Audio duration, sample rate, channel count & waveform signature for voice notes
 *
 * Strictly hides internal storage URLs (e.g. Supabase storage project refs).
 */

import { isInternalMediaHost } from "@/lib/fyop/fyopEngine";

export type MediaKind = "image" | "video" | "audio" | "none";

export interface VideoKeyframe {
  label: string;
  timeSec: number;
  dataUrl: string;
  dHash: string | null;
  aHash: string | null;
}

export interface MediaOriginClues {
  createdAt: string | null;
  detectedPlatforms: string[];
  embeddedUrls: string[];
  videoIds: string[];
  handles: string[];
  creatorText: string | null;
}

export interface MediaSourceForensics {
  kind: MediaKind;
  fileSha256: string | null;
  dHash: string | null;
  aHash: string | null;
  container: string | null;
  dimensions: string | null;
  durationSec: number | null;
  sampleRate: number | null;
  channels: number | null;
  waveformBars: number[];
  encoderMarkers: string[];
  keyframeDataUrl: string | null;
  keyframes: VideoKeyframe[];
  originClues: MediaOriginClues;
  byteLength: number | null;
}

const ENCODER_SIGNATURES: Array<{ pattern: RegExp; label: string }> = [
  { pattern: /tiktok|musical\.ly|tt_vid|vid:v0/i, label: "TikTok" },
  { pattern: /bytedance|capcut|jianying|com\.bytedance/i, label: "CapCut / ByteDance" },
  { pattern: /instagram|ig_media|com\.instagram/i, label: "Instagram" },
  { pattern: /facebook|fb_video|fbcdn|com\.facebook/i, label: "Facebook / Meta" },
  { pattern: /whatsapp/i, label: "WhatsApp" },
  { pattern: /snapchat/i, label: "Snapchat" },
  { pattern: /twitter|x\.com|twimg/i, label: "X / Twitter" },
  { pattern: /youtube|googlevideo|youtu\.be/i, label: "YouTube" },
  { pattern: /Lavf[\d.]*/i, label: "FFmpeg / Lavf" },
  { pattern: /Lavc[\d.]*/i, label: "FFmpeg Codec" },
  { pattern: /HandBrake/i, label: "HandBrake" },
  { pattern: /InShot/i, label: "InShot" },
  { pattern: /Adobe\s*Photoshop|Photoshop/i, label: "Adobe Photoshop" },
  { pattern: /Premiere|Adobe\s*Media/i, label: "Adobe Premiere" },
  { pattern: /Canva/i, label: "Canva" },
  { pattern: /GIMP/i, label: "GIMP" },
  { pattern: /DaVinci|Blackmagic/i, label: "DaVinci Resolve" },
  { pattern: /QuickTime|Apple/i, label: "Apple / QuickTime" },
  { pattern: /iPhone|iPad/i, label: "iPhone / iPad" },
  { pattern: /Android/i, label: "Android Media" },
  { pattern: /OpusHead|libopus/i, label: "Opus Audio" },
  { pattern: /LAME[\d.]*/i, label: "LAME MP3" },
  { pattern: /Audacity/i, label: "Audacity" },
  { pattern: /GarageBand/i, label: "GarageBand" },
  { pattern: /Chrome|MediaRecorder/i, label: "Browser Recorder" },
  { pattern: /obs-studio|OBS/i, label: "OBS Studio" },
  { pattern: /KineMaster/i, label: "KineMaster" },
  { pattern: /VN Video/i, label: "VN Editor" },
];

const PLATFORM_MARKERS: Array<{ pattern: RegExp; label: string }> = [
  { pattern: /tiktok|musical\.ly|vid:v0|aigc_info/i, label: "TikTok" },
  { pattern: /bytedance|capcut|jianying/i, label: "CapCut" },
  { pattern: /instagram|ig_media|com\.instagram/i, label: "Instagram" },
  { pattern: /facebook|fb_video|fbcdn|com\.facebook/i, label: "Facebook" },
  { pattern: /whatsapp/i, label: "WhatsApp" },
  { pattern: /snapchat/i, label: "Snapchat" },
  { pattern: /twitter|twimg/i, label: "X / Twitter" },
  { pattern: /youtube|googlevideo/i, label: "YouTube" },
];

const EMPTY_CLUES: MediaOriginClues = {
  createdAt: null,
  detectedPlatforms: [],
  embeddedUrls: [],
  videoIds: [],
  handles: [],
  creatorText: null,
};

export function detectMediaKind(mediaUrl?: string | null, mediaType?: string | null): MediaKind {
  if (!mediaUrl) return "none";
  const mt = (mediaType || "").toLowerCase();
  if (mt === "video") return "video";
  if (mt === "audio") return "audio";
  if (mt === "image") return "image";
  if (/\.(mp4|mov|webm|m4v|mkv)(\?|#|$)/i.test(mediaUrl)) return "video";
  if (/\.(mp3|wav|ogg|m4a|opus|aac|flac)(\?|#|$)/i.test(mediaUrl)) return "audio";
  return "image";
}

export function detectContainerFromBytes(buf: ArrayBuffer): string | null {
  const bytes = new Uint8Array(buf);
  if (bytes.length < 12) return null;
  const ascii = (start: number, len: number) =>
    String.fromCharCode(...bytes.slice(start, Math.min(bytes.length, start + len)));

  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "JPEG Image";
  if (bytes[0] === 0x89 && ascii(1, 3) === "PNG") return "PNG Image";
  if (ascii(0, 4) === "GIF8") return "GIF Animation";
  if (ascii(0, 4) === "RIFF" && ascii(8, 4) === "WEBP") return "WebP Image";
  if (ascii(0, 4) === "RIFF" && ascii(8, 4) === "WAVE") return "WAV Audio";
  if (ascii(0, 4) === "OggS") {
    const head = ascii(28, 12);
    if (head.includes("OpusHead")) return "OGG / Opus Voice Note";
    if (head.includes("vorbis")) return "OGG / Vorbis Audio";
    return "OGG Container";
  }
  if (ascii(0, 4) === "fLaC") return "FLAC Audio";
  if (ascii(0, 3) === "ID3" || (bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0)) return "MP3 Audio";
  if (bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3) {
    return "WebM / MKV Stream";
  }
  if (ascii(4, 4) === "ftyp") {
    const brand = ascii(8, 4).trim();
    if (/^(M4A|m4a|M4B)$/i.test(brand)) return `M4A Audio (${brand})`;
    if (/^qt$/i.test(brand)) return "QuickTime MOV Video";
    return `MP4 / ISO-BMFF (${brand || "isom"})`;
  }
  return null;
}

function bytesToPrintableAscii(bytes: Uint8Array, cap = 512 * 1024): string {
  const limit = Math.min(bytes.length, cap);
  let text = "";
  for (let i = 0; i < limit; i++) {
    const c = bytes[i];
    text += c >= 32 && c <= 126 ? String.fromCharCode(c) : " ";
  }
  return text;
}

export function scanEncoderMarkers(buf: ArrayBuffer): string[] {
  const text = bytesToPrintableAscii(new Uint8Array(buf));
  const found = new Set<string>();
  for (const sig of ENCODER_SIGNATURES) {
    if (sig.pattern.test(text)) found.add(sig.label);
  }
  return Array.from(found);
}

/**
 * Parses MP4/MOV `mvhd` creation timestamp (seconds since 1904-01-01 UTC).
 */
function parseMp4CreationDate(bytes: Uint8Array): string | null {
  const limit = Math.min(bytes.length - 20, 512 * 1024);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  for (let i = 4; i < limit; i++) {
    // 'mvhd' = 0x6d 0x76 0x68 0x64
    if (bytes[i] === 0x6d && bytes[i + 1] === 0x76 && bytes[i + 2] === 0x68 && bytes[i + 3] === 0x64) {
      const version = bytes[i + 4];
      const macEpochMs = Date.UTC(1904, 0, 1);
      let secs = 0;
      if (version === 0 && i + 12 <= bytes.length) {
        secs = view.getUint32(i + 8, false);
      } else if (version === 1 && i + 16 <= bytes.length) {
        const hi = view.getUint32(i + 8, false);
        const lo = view.getUint32(i + 12, false);
        secs = hi * 4294967296 + lo;
      }
      if (secs > 3000000000) {
        const ms = macEpochMs + secs * 1000;
        const year = new Date(ms).getUTCFullYear();
        if (year >= 2005 && year <= new Date().getUTCFullYear() + 1) {
          return new Date(ms).toISOString();
        }
      }
    }
  }
  return null;
}

export function extractMediaOriginClues(buf: ArrayBuffer): MediaOriginClues {
  const bytes = new Uint8Array(buf);
  const text = bytesToPrintableAscii(bytes);

  const detectedPlatforms = Array.from(
    new Set(PLATFORM_MARKERS.filter((m) => m.pattern.test(text)).map((m) => m.label)),
  );

  // Extract genuine external URLs embedded inside XMP / MP4 / metadata atoms (exclude schemas & internal storage)
  const rawUrls = text.match(/https?:\/\/[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}(?:\/[^\s"'<>\\){}\]]{0,140})?/g) || [];
  const embeddedUrls = Array.from(
    new Set(
      rawUrls
        .map((u) => u.replace(/[.,;:'")\]}>]+$/, ""))
        .filter((u) => {
          const low = u.toLowerCase();
          if (isInternalMediaHost(low)) return false;
          if (
            low.includes("w3.org") ||
            low.includes("ns.adobe.com") ||
            low.includes("purl.org") ||
            low.includes("iptc.org") ||
            low.includes("schema.org") ||
            low.includes("c2pa.org") ||
            low.includes("exif.org")
          ) {
            return false;
          }
          return true;
        }),
    ),
  ).slice(0, 6);

  // Extract TikTok / ByteDance style video IDs (e.g. vid:v09044g40000...)
  const videoIdMatches = text.match(/\b(?:vid:)?v[0-9a-f]{12,32}\b/gi) || [];
  const videoIds = Array.from(new Set(videoIdMatches.map((id) => id.replace(/^vid:/i, "")))).slice(0, 4);

  // Extract embedded social @handles conservatively (avoid emails & garbage)
  const handleMatches = text.match(/(?:^|[\s"'(=[:])@([a-zA-Z][a-zA-Z0-9_.]{3,28})\b/g) || [];
  const handles = Array.from(
    new Set(
      handleMatches
        .map((m) => m.replace(/^[^@]*@/, "@"))
        .filter((h) => !/@(gmail|yahoo|outlook|hotmail|icloud|proton|adobe|apple|google)/i.test(h)),
    ),
  ).slice(0, 4);

  // Extract XMP creator / title if present
  let creatorText: string | null = null;
  const xmpCreator =
    text.match(/<dc:creator[^>]*>[\s\S]{0,60}?<rdf:li[^>]*>([^<]{2,60})<\/rdf:li>/i) ||
    text.match(/xmp:CreatorTool="([^"]{2,60})"/i) ||
    text.match(/<dc:title[^>]*>[\s\S]{0,60}?<rdf:li[^>]*>([^<]{2,80})<\/rdf:li>/i);
  if (xmpCreator?.[1]) {
    creatorText = xmpCreator[1].trim();
  }

  return {
    createdAt: parseMp4CreationDate(bytes),
    detectedPlatforms,
    embeddedUrls,
    videoIds,
    handles,
    creatorText,
  };
}

async function sha256HexShort(buf: ArrayBuffer): Promise<string | null> {
  try {
    const digest = await crypto.subtle.digest("SHA-256", buf);
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("")
      .toUpperCase();
  } catch {
    return null;
  }
}

function computeCanvasHashes(source: CanvasImageSource, w: number, h: number): { dHash: string; aHash: string } | null {
  try {
    const c = document.createElement("canvas");
    c.width = 9;
    c.height = 8;
    const ctx = c.getContext("2d", { willReadFrequently: true });
    if (!ctx) return null;
    ctx.drawImage(source, 0, 0, w, h, 0, 0, 9, 8);
    const data = ctx.getImageData(0, 0, 9, 8).data;
    const gray: number[] = [];
    for (let i = 0; i < data.length; i += 4) {
      gray.push(Math.round(0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2]));
    }
    let dBits = "";
    for (let row = 0; row < 8; row++) {
      for (let col = 0; col < 8; col++) {
        dBits += gray[row * 9 + col] > gray[row * 9 + col + 1] ? "1" : "0";
      }
    }
    const dHash = bitsToHex(dBits);

    const ca = document.createElement("canvas");
    ca.width = 8;
    ca.height = 8;
    const ctxA = ca.getContext("2d", { willReadFrequently: true });
    if (!ctxA) return { dHash, aHash: dHash };
    ctxA.drawImage(source, 0, 0, w, h, 0, 0, 8, 8);
    const dataA = ctxA.getImageData(0, 0, 8, 8).data;
    const grayA: number[] = [];
    let sum = 0;
    for (let i = 0; i < dataA.length; i += 4) {
      const lum = Math.round(0.299 * dataA[i] + 0.587 * dataA[i + 1] + 0.114 * dataA[i + 2]);
      grayA.push(lum);
      sum += lum;
    }
    const avg = sum / grayA.length;
    const aBits = grayA.map((v) => (v >= avg ? "1" : "0")).join("");
    return { dHash, aHash: bitsToHex(aBits) };
  } catch {
    return null;
  }
}

function bitsToHex(bits: string): string {
  let out = "";
  for (let i = 0; i < bits.length; i += 4) {
    out += parseInt(bits.slice(i, i + 4), 2).toString(16);
  }
  return out.toUpperCase();
}

async function computeImageVisualHashes(mediaUrl: string): Promise<{ dHash: string | null; aHash: string | null; dimensions: string | null }> {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    const timer = window.setTimeout(() => resolve({ dHash: null, aHash: null, dimensions: null }), 4500);
    img.onload = () => {
      window.clearTimeout(timer);
      const dims = img.naturalWidth ? `${img.naturalWidth}×${img.naturalHeight}px` : null;
      const hashes = computeCanvasHashes(img, img.naturalWidth, img.naturalHeight);
      resolve({
        dHash: hashes?.dHash ?? null,
        aHash: hashes?.aHash ?? null,
        dimensions: dims,
      });
    };
    img.onerror = () => {
      window.clearTimeout(timer);
      const plain = new Image();
      plain.onload = () =>
        resolve({
          dHash: null,
          aHash: null,
          dimensions: plain.naturalWidth ? `${plain.naturalWidth}×${plain.naturalHeight}px` : null,
        });
      plain.onerror = () => resolve({ dHash: null, aHash: null, dimensions: null });
      plain.src = mediaUrl;
    };
    img.src = mediaUrl;
  });
}

function seekVideoOnce(video: HTMLVideoElement, timeSec: number): Promise<void> {
  return new Promise((resolve) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      window.clearTimeout(t);
      video.removeEventListener("seeked", finish);
      resolve();
    };
    const t = window.setTimeout(finish, 2600);
    video.addEventListener("seeked", finish, { once: true });
    try {
      video.currentTime = timeSec;
    } catch {
      finish();
    }
  });
}

async function captureVideoKeyframes(mediaUrl: string): Promise<{
  dHash: string | null;
  aHash: string | null;
  dimensions: string | null;
  durationSec: number | null;
  keyframeDataUrl: string | null;
  keyframes: VideoKeyframe[];
}> {
  return new Promise((resolve) => {
    const video = document.createElement("video");
    video.crossOrigin = "anonymous";
    video.muted = true;
    video.playsInline = true;
    video.preload = "auto";
    let settled = false;

    const cleanup = () => {
      try {
        video.pause();
        video.removeAttribute("src");
        video.load();
      } catch {}
    };

    const finish = (val: {
      dHash: string | null;
      aHash: string | null;
      dimensions: string | null;
      durationSec: number | null;
      keyframeDataUrl: string | null;
      keyframes: VideoKeyframe[];
    }) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      cleanup();
      resolve(val);
    };

    const timer = window.setTimeout(
      () =>
        finish({
          dHash: null,
          aHash: null,
          dimensions: video.videoWidth ? `${video.videoWidth}×${video.videoHeight}` : null,
          durationSec: Number.isFinite(video.duration) ? video.duration : null,
          keyframeDataUrl: null,
          keyframes: [],
        }),
      9500,
    );

    video.onloadedmetadata = async () => {
      const dur = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : null;
      const dims = video.videoWidth ? `${video.videoWidth}×${video.videoHeight}` : null;
      const targets: Array<{ label: string; t: number }> =
        dur && dur >= 3.5
          ? [
              { label: "Start", t: Math.max(0.4, Number((dur * 0.12).toFixed(1))) },
              { label: "Middle", t: Number((dur * 0.48).toFixed(1)) },
              { label: "Late", t: Math.max(0.8, Number((dur * 0.8).toFixed(1))) },
            ]
          : [{ label: "Frame", t: dur ? Math.min(0.4, dur * 0.4) : 0.2 }];

      const frames: VideoKeyframe[] = [];
      for (const item of targets) {
        if (settled) break;
        await seekVideoOnce(video, item.t);
        try {
          const w = Math.min(video.videoWidth || 640, 640);
          const scale = video.videoWidth ? w / video.videoWidth : 1;
          const h = Math.round((video.videoHeight || 360) * scale);
          const c = document.createElement("canvas");
          c.width = w;
          c.height = h;
          const ctx = c.getContext("2d");
          if (ctx && video.videoWidth) {
            ctx.drawImage(video, 0, 0, w, h);
            const dataUrl = c.toDataURL("image/jpeg", 0.84);
            const hashes = computeCanvasHashes(c, w, h);
            frames.push({
              label: item.label,
              timeSec: item.t,
              dataUrl,
              dHash: hashes?.dHash ?? null,
              aHash: hashes?.aHash ?? null,
            });
          }
        } catch {
          // CORS-tainted canvas
          break;
        }
      }

      const primary = frames[Math.min(1, Math.max(0, frames.length - 1))] || frames[0] || null;
      finish({
        dHash: primary?.dHash ?? null,
        aHash: primary?.aHash ?? null,
        dimensions: dims,
        durationSec: dur,
        keyframeDataUrl: primary?.dataUrl ?? null,
        keyframes: frames,
      });
    };

    video.onerror = () =>
      finish({
        dHash: null,
        aHash: null,
        dimensions: null,
        durationSec: null,
        keyframeDataUrl: null,
        keyframes: [],
      });

    video.src = mediaUrl;
  });
}

async function analyzeAudioBytes(buf: ArrayBuffer): Promise<{
  durationSec: number | null;
  sampleRate: number | null;
  channels: number | null;
  waveformBars: number[];
}> {
  const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) return { durationSec: null, sampleRate: null, channels: null, waveformBars: [] };
  let ctx: AudioContext | null = null;
  try {
    ctx = new AudioCtx();
    const decoded = await ctx.decodeAudioData(buf.slice(0));
    const ch0 = decoded.getChannelData(0);
    const barCount = 36;
    const step = Math.max(1, Math.floor(ch0.length / barCount));
    const bars: number[] = [];
    let maxPeak = 0.001;
    for (let i = 0; i < barCount; i++) {
      let peak = 0;
      const start = i * step;
      const end = Math.min(ch0.length, start + step);
      for (let j = start; j < end; j++) {
        const a = Math.abs(ch0[j]);
        if (a > peak) peak = a;
      }
      bars.push(peak);
      if (peak > maxPeak) maxPeak = peak;
    }
    return {
      durationSec: Number.isFinite(decoded.duration) ? decoded.duration : null,
      sampleRate: decoded.sampleRate,
      channels: decoded.numberOfChannels,
      waveformBars: bars.map((v) => Math.max(0.1, Number((v / maxPeak).toFixed(2)))),
    };
  } catch {
    return { durationSec: null, sampleRate: null, channels: null, waveformBars: [] };
  } finally {
    try {
      await ctx?.close();
    } catch {}
  }
}

export async function inspectMediaSource(
  mediaUrl?: string | null,
  mediaType?: string | null,
): Promise<MediaSourceForensics> {
  const kind = detectMediaKind(mediaUrl, mediaType);
  if (!mediaUrl || kind === "none") {
    return {
      kind: "none",
      fileSha256: null,
      dHash: null,
      aHash: null,
      container: null,
      dimensions: null,
      durationSec: null,
      sampleRate: null,
      channels: null,
      waveformBars: [],
      encoderMarkers: [],
      keyframeDataUrl: null,
      keyframes: [],
      originClues: EMPTY_CLUES,
      byteLength: null,
    };
  }

  let fileSha256: string | null = null;
  let container: string | null = null;
  let encoderMarkers: string[] = [];
  let originClues: MediaOriginClues = EMPTY_CLUES;
  let byteLength: number | null = null;
  let audioMeta: {
    durationSec: number | null;
    sampleRate: number | null;
    channels: number | null;
    waveformBars: number[];
  } = { durationSec: null, sampleRate: null, channels: null, waveformBars: [] };

  try {
    const headers: HeadersInit =
      kind === "video" || kind === "image"
        ? { Range: "bytes=0-524287" }
        : {};
    const res = await fetch(mediaUrl, {
      method: "GET",
      mode: "cors",
      credentials: "omit",
      headers,
      signal: AbortSignal.timeout(5500),
    });
    if (res.ok || res.status === 206) {
      const buf = await res.arrayBuffer();
      const rangeHeader = res.headers.get("content-range");
      if (rangeHeader && rangeHeader.includes("/")) {
        const total = parseInt(rangeHeader.split("/")[1] || "", 10);
        if (Number.isFinite(total)) byteLength = total;
      } else {
        byteLength = buf.byteLength;
      }
      container = detectContainerFromBytes(buf);
      encoderMarkers = scanEncoderMarkers(buf);
      originClues = extractMediaOriginClues(buf);
      fileSha256 = await sha256HexShort(buf);

      if (kind === "audio" && buf.byteLength <= 8 * 1024 * 1024) {
        audioMeta = await analyzeAudioBytes(buf);
      }
    }
  } catch {
    // CORS or network — server mediaProbe will fill this in!
  }

  if (kind === "image") {
    const visual = await computeImageVisualHashes(mediaUrl);
    return {
      kind,
      fileSha256,
      dHash: visual.dHash,
      aHash: visual.aHash,
      container,
      dimensions: visual.dimensions,
      durationSec: null,
      sampleRate: null,
      channels: null,
      waveformBars: [],
      encoderMarkers,
      keyframeDataUrl: null,
      keyframes: [],
      originClues,
      byteLength,
    };
  }

  if (kind === "video") {
    const frame = await captureVideoKeyframes(mediaUrl);
    return {
      kind,
      fileSha256,
      dHash: frame.dHash,
      aHash: frame.aHash,
      container,
      dimensions: frame.dimensions,
      durationSec: frame.durationSec,
      sampleRate: null,
      channels: null,
      waveformBars: [],
      encoderMarkers,
      keyframeDataUrl: frame.keyframeDataUrl,
      keyframes: frame.keyframes,
      originClues,
      byteLength,
    };
  }

  return {
    kind: "audio",
    fileSha256,
    dHash: null,
    aHash: null,
    container,
    dimensions: null,
    durationSec: audioMeta.durationSec,
    sampleRate: audioMeta.sampleRate,
    channels: audioMeta.channels,
    waveformBars: audioMeta.waveformBars,
    encoderMarkers,
    keyframeDataUrl: null,
    keyframes: [],
    originClues,
    byteLength,
  };
}
