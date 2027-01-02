/**
 * Message & media notification preview formatter with strict privacy controls.
 * Produces rich WhatsApp/Telegram-style titles and bodies while respecting
 * per-user content, sender name, avatar, and lock-screen privacy preferences.
 */

export type MessageMediaKind =
  | "text"
  | "image"
  | "video"
  | "audio"
  | "voice"
  | "file"
  | "sticker"
  | "flick"
  | "music"
  | "location";

export interface MessagePreviewInput {
  senderName?: string | null;
  senderHandle?: string | null;
  senderAvatarUrl?: string | null;
  groupName?: string | null;
  text?: string | null;
  mediaType?: MessageMediaKind | string | null;
  fileName?: string | null;
  durationSec?: number | null;
  isCameraFlick?: boolean;
  /** Privacy preferences */
  showContent: boolean;
  showSenderName: boolean;
  showProfilePicture: boolean;
  hideOnLockScreen?: boolean;
}

export interface FormattedMessageNotification {
  title: string;
  body: string;
  avatarUrl?: string;
  androidVisibility: 0 | 1; // 0 = VISIBILITY_PRIVATE, 1 = VISIBILITY_PUBLIC
  mediaLabel?: string;
}

function formatDuration(sec: number | null | undefined): string {
  if (!sec || !Number.isFinite(sec) || sec <= 0) return "";
  const total = Math.round(sec);
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

export function buildMediaLabel(
  mediaType: string | null | undefined,
  opts?: { fileName?: string | null; durationSec?: number | null; isCameraFlick?: boolean },
): string | null {
  if (opts?.isCameraFlick || mediaType === "flick") return "Sent you a Flick";
  const mt = (mediaType || "").toLowerCase().trim();
  switch (mt) {
    case "image":
    case "photo":
      return "Photo";
    case "video":
      return "Video";
    case "audio":
    case "voice": {
      const dur = formatDuration(opts?.durationSec);
      return dur ? `Voice message (${dur})` : "Voice message";
    }
    case "file":
    case "document": {
      const cleanName = (opts?.fileName || "").trim().slice(0, 64);
      return cleanName ? `File: ${cleanName}` : "Sent a file";
    }
    case "sticker":
      return "Sticker";
    case "music":
      return "Shared a song";
    case "location":
      return "Shared a location";
    default:
      return null;
  }
}

export function formatMessageNotification(
  input: MessagePreviewInput,
): FormattedMessageNotification {
  const isGroup = Boolean(input.groupName && input.groupName.trim());
  const cleanSender =
    (input.senderName || "").trim() ||
    (input.senderHandle ? `@${input.senderHandle.replace(/^@+/, "").trim()}` : "") ||
    "Someone";
  const cleanGroup = (input.groupName || "").trim();

  const title = !input.showSenderName
    ? isGroup
      ? "New group message"
      : "New message"
    : isGroup
      ? cleanGroup
      : cleanSender;

  const mediaLabel = buildMediaLabel(input.mediaType, {
    fileName: input.fileName,
    durationSec: input.durationSec,
    isCameraFlick: input.isCameraFlick,
  });

  let body: string;
  if (!input.showContent) {
    body = isGroup ? "You have a new group message" : "You have a new message";
  } else {
    const cleanText = (input.text || "").replace(/\s+/g, " ").trim().slice(0, 220);
    if (cleanText) {
      body = isGroup && input.showSenderName ? `${cleanSender}: ${cleanText}` : cleanText;
    } else if (mediaLabel) {
      body = isGroup && input.showSenderName ? `${cleanSender}: ${mediaLabel}` : mediaLabel;
    } else {
      body = isGroup ? "New message in group" : "New message on Flick";
    }
  }

  const avatarUrl =
    input.showProfilePicture &&
    typeof input.senderAvatarUrl === "string" &&
    input.senderAvatarUrl.startsWith("https://")
      ? input.senderAvatarUrl
      : undefined;

  const androidVisibility: 0 | 1 =
    !input.showContent || !input.showSenderName || input.hideOnLockScreen ? 0 : 1;

  return {
    title,
    body,
    avatarUrl,
    androidVisibility,
    mediaLabel: mediaLabel ?? undefined,
  };
}
