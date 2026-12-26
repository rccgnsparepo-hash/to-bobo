/**
 * Central push notification category policy for Flick.
 *
 * IMPORTANT (Current Release):
 * Only NEWS_WIRE is enabled for remote/OS push delivery.
 * All other categories remain stored, synced, and visible inside the app
 * when connected, but are gated off at the push dispatcher level.
 */

export type PushCategory =
  | "NEWS_WIRE"
  | "DIRECT_MESSAGE"
  | "GROUP_MESSAGE"
  | "STORY_REPLY"
  | "STORY_REACTION"
  | "LIKE"
  | "COMMENT"
  | "MENTION"
  | "FRIEND_REQUEST"
  | "TYPING"
  | "CALL"
  | "SYSTEM";

export const PUSH_CATEGORY_CONFIG: Readonly<
  Record<PushCategory, { enabled: boolean; androidChannelId: string; description: string }>
> = {
  NEWS_WIRE: {
    enabled: true,
    androidChannelId: "news",
    description: "Official News Wire bulletins and breaking updates",
  },
  DIRECT_MESSAGE: {
    enabled: false,
    androidChannelId: "messages",
    description: "Direct chat messages (stored & synced in DB; push disabled for this release)",
  },
  GROUP_MESSAGE: {
    enabled: false,
    androidChannelId: "messages",
    description: "Group chat messages (push disabled for this release)",
  },
  STORY_REPLY: {
    enabled: false,
    androidChannelId: "stories",
    description: "Replies to stories (push disabled for this release)",
  },
  STORY_REACTION: {
    enabled: false,
    androidChannelId: "stories",
    description: "Reactions on stories (push disabled for this release)",
  },
  LIKE: {
    enabled: false,
    androidChannelId: "likes",
    description: "Likes on posts and comments (push disabled for this release)",
  },
  COMMENT: {
    enabled: false,
    androidChannelId: "posts",
    description: "Comments on posts (push disabled for this release)",
  },
  MENTION: {
    enabled: false,
    androidChannelId: "posts",
    description: "Mentions and tags (push disabled for this release)",
  },
  FRIEND_REQUEST: {
    enabled: false,
    androidChannelId: "posts",
    description: "Follows and friend requests (push disabled for this release)",
  },
  TYPING: {
    enabled: false,
    androidChannelId: "typing",
    description: "Typing indicators (push disabled for this release)",
  },
  CALL: {
    enabled: false,
    androidChannelId: "messages",
    description: "Incoming voice/video calls (push disabled for this release)",
  },
  SYSTEM: {
    enabled: false,
    androidChannelId: "news",
    description: "System announcements (push disabled for this release)",
  },
};

export function normalizePushCategory(rawKind: string | null | undefined): PushCategory {
  const k = String(rawKind ?? "").trim().toLowerCase();
  switch (k) {
    case "news":
    case "news_wire":
    case "breaking":
    case "institutional_news":
      return "NEWS_WIRE";
    case "message":
    case "dm":
    case "direct_message":
    case "message_reply":
    case "message_reaction":
      return "DIRECT_MESSAGE";
    case "group_message":
      return "GROUP_MESSAGE";
    case "story_reply":
      return "STORY_REPLY";
    case "story":
    case "story_reaction":
    case "story_mention":
    case "like_story":
      return "STORY_REACTION";
    case "like":
    case "like_comment":
    case "reaction":
      return "LIKE";
    case "comment":
      return "COMMENT";
    case "mention":
    case "tag":
      return "MENTION";
    case "follow":
    case "friend_request":
      return "FRIEND_REQUEST";
    case "typing":
      return "TYPING";
    case "call":
      return "CALL";
    default:
      return "SYSTEM";
  }
}

/** True only when the category is enabled for remote/OS push delivery in this release. */
export function isPushCategoryEnabled(rawKind: string | null | undefined): boolean {
  const category = normalizePushCategory(rawKind);
  return PUSH_CATEGORY_CONFIG[category].enabled;
}
