/**
 * Central push notification category policy for Flick.
 *
 * Single source of truth used by client dispatchers and notification checks.
 * All user-facing social events (direct messages, likes, comments, replies,
 * mentions, follows, stories, calls, News Wire, and account alerts) are enabled
 * for remote OS push delivery. Typing indicators stay live in-app only so they
 * never wake a locked device.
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
  Record<
    PushCategory,
    { enabled: boolean; androidChannelId: string; priority: number; description: string }
  >
> = {
  NEWS_WIRE: {
    enabled: true,
    androidChannelId: "news_v2",
    priority: 9,
    description: "Official News Wire bulletins and breaking updates",
  },
  DIRECT_MESSAGE: {
    enabled: true,
    androidChannelId: "messages_v2",
    priority: 10,
    description: "Direct chat messages and replies",
  },
  GROUP_MESSAGE: {
    enabled: true,
    androidChannelId: "messages_v2",
    priority: 10,
    description: "Group chat messages",
  },
  STORY_REPLY: {
    enabled: true,
    androidChannelId: "stories_v2",
    priority: 9,
    description: "Replies to stories",
  },
  STORY_REACTION: {
    enabled: true,
    androidChannelId: "stories_v2",
    priority: 7,
    description: "New stories and reactions on stories",
  },
  LIKE: {
    enabled: true,
    androidChannelId: "likes_v2",
    priority: 7,
    description: "Likes and reactions on posts and comments",
  },
  COMMENT: {
    enabled: true,
    androidChannelId: "posts_v2",
    priority: 9,
    description: "Comments and replies on posts",
  },
  MENTION: {
    enabled: true,
    androidChannelId: "posts_v2",
    priority: 10,
    description: "Mentions and tags",
  },
  FRIEND_REQUEST: {
    enabled: true,
    androidChannelId: "social_v2",
    priority: 8,
    description: "New followers and friend requests",
  },
  TYPING: {
    enabled: true,
    androidChannelId: "typing",
    priority: 4,
    description: "Smart real-time typing activity alerts updated in place per chat",
  },
  CALL: {
    enabled: true,
    androidChannelId: "calls_v2",
    priority: 10,
    description: "Incoming voice and video calls",
  },
  SYSTEM: {
    enabled: true,
    androidChannelId: "account_v2",
    priority: 8,
    description: "Account, security, and verification updates",
  },
};

export function normalizePushCategory(rawKind: string | null | undefined): PushCategory {
  const k = String(rawKind ?? "").trim().toLowerCase();
  switch (k) {
    case "news":
    case "news_wire":
    case "news_video":
    case "creator_video":
    case "breaking":
    case "breaking_news":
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
    case "reply":
    case "post":
      return "COMMENT";
    case "mention":
    case "tag":
      return "MENTION";
    case "follow":
    case "friend_request":
      return "FRIEND_REQUEST";
    case "typing":
    case "typing_start":
    case "typing_stop":
    case "typing_sent":
      return "TYPING";
    case "call":
    case "call_invite":
    case "call_cancel":
    case "call_end":
    case "call_missed":
    case "call_answered":
      return "CALL";
    default:
      return "SYSTEM";
  }
}

export function getAndroidChannelForKind(rawKind: string | null | undefined): string {
  return PUSH_CATEGORY_CONFIG[normalizePushCategory(rawKind)].androidChannelId;
}

/** True when the category is enabled for remote/OS push delivery. */
export function isPushCategoryEnabled(rawKind: string | null | undefined): boolean {
  const category = normalizePushCategory(rawKind);
  return PUSH_CATEGORY_CONFIG[category].enabled;
}
