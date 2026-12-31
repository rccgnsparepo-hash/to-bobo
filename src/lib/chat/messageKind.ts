/**
 * Shared classifier for Snapchat-style chat alerts:
 * - "New Flick" is strictly reserved for media captured directly from the in-app camera.
 * - Text messages, gallery uploads, voice notes, and files are always "New Chat" (never "New Flick").
 */
import { formatMusicSharePreview, stripMusicShareToken } from "@/lib/music/musicShare";
import { parseStoryReplySnippet } from "@/lib/storyReply";

export const CAMERA_FLICK_PREFIX = "flick-snap-";

export interface MessageKindInput {
  media_type?: string | null;
  media_url?: string | null;
  content?: string | null;
  is_camera_flick?: boolean | null;
}

export function isCameraFlickMessage(msg: MessageKindInput | null | undefined): boolean {
  if (!msg) return false;
  if (msg.is_camera_flick === true) return true;

  const mediaType = (msg.media_type || "").toLowerCase();
  if (mediaType === "camera_flick") return true;

  const isVisualMedia = mediaType === "image" || mediaType === "video";
  if (!isVisualMedia) return false;

  const url = (msg.media_url || "").toLowerCase();
  const content = (msg.content || "").trim().toLowerCase();
  return (
    url.includes(CAMERA_FLICK_PREFIX) ||
    url.includes("camera-flick-") ||
    content.startsWith(CAMERA_FLICK_PREFIX) ||
    content.startsWith("[flick_cam]")
  );
}

/**
 * Human-friendly label for unread row badges and notification headers.
 */
export function getInboundChatKindLabel(msg: MessageKindInput | null | undefined): "New Flick" | "New Chat" {
  return isCameraFlickMessage(msg) ? "New Flick" : "New Chat";
}

/**
 * Human-friendly snippet preview for incoming chat notifications and banners.
 */
export function getInboundChatSnippet(msg: MessageKindInput | null | undefined): string {
  if (!msg) return "New Chat";
  const isCam = isCameraFlickMessage(msg);
  const mediaType = (msg.media_type || "").toLowerCase();
  const rawContent = (msg.content || "").trim();

  if (isCam) {
    return mediaType === "video" ? "🎥 Sent you a Flick" : "📸 Sent you a Flick";
  }

  const musicLabel = formatMusicSharePreview(rawContent);
  if (musicLabel) {
    const rest = stripMusicShareToken(rawContent);
    return rest ? `${musicLabel} · ${rest}` : musicLabel;
  }

  const storyReply = parseStoryReplySnippet(rawContent);
  if (storyReply) {
    return "Replied to a story";
  }

  // Hide raw auto-generated camera filenames if ever present
  const cleanedContent = rawContent.toLowerCase().startsWith(CAMERA_FLICK_PREFIX)
    ? ""
    : rawContent.replace(/^\[FLICK_CAM\]\s*/i, "");

  if (cleanedContent) {
    return cleanedContent;
  }

  if (mediaType === "audio") return "🎙️ Voice note";
  if (mediaType === "image") return "📷 Photo";
  if (mediaType === "video") return "🎥 Video";
  if (mediaType === "fashion_look") return "Fashion look";
  return "New Chat";
}

/**
 * Clean caption shown under media inside Thread bubbles (strips internal camera marker filenames).
 */
export function getDisplayMediaCaption(content: string | null | undefined): string | null {
  if (!content) return null;
  const trimmed = content.trim();
  if (!trimmed) return null;
  if (trimmed.toLowerCase().startsWith(CAMERA_FLICK_PREFIX)) return null;
  if (/^\[FLICK_CAM\]/i.test(trimmed)) {
    const rest = trimmed.replace(/^\[FLICK_CAM\]\s*/i, "").trim();
    return rest || null;
  }
  return trimmed;
}
