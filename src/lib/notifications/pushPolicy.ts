/**
 * Central push notification category policy for Flick.
 *
 * Single source of truth used by client dispatchers and notification checks.
 * Typing indicators are strictly ephemeral in-app events and NEVER delivered
 * as push notifications, inbox events, or Android shade notifications.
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
  | "MUSIC"
  | "UPDATES"
  | "MTU_SPACE"
  | "ENGAGEMENT"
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
    description: "News Wire bulletins, Discover creator uploads, and breaking updates",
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
    enabled: false,
    androidChannelId: "messages_v2",
    priority: 0,
    description: "Typing indicators remain strictly in-app and ephemeral (never pushed).",
  },
  CALL: {
    enabled: true,
    androidChannelId: "calls_v2",
    priority: 10,
    description: "Incoming and missed voice or video calls",
  },
  MUSIC: {
    enabled: true,
    androidChannelId: "music_v2",
    priority: 6,
    description: "New music releases and followed artist updates",
  },
  UPDATES: {
    enabled: true,
    androidChannelId: "updates_v2",
    priority: 6,
    description: "Major Flick feature releases and product announcements",
  },
  MTU_SPACE: {
    enabled: true,
    androidChannelId: "mtu_space_v2",
    priority: 8,
    description: "MTU Space, Alumni announcements, events, and mentorship updates",
  },
  ENGAGEMENT: {
    enabled: true,
    androidChannelId: "updates_v2",
    priority: 5,
    description: "Optional profile completion and gentle community reminders",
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
    case "music":
    case "music_release":
    case "artist_update":
      return "MUSIC";
    case "product_update":
    case "feature_announcement":
    case "app_update":
    case "whats_new":
      return "UPDATES";
    case "mtu_space":
    case "alumni":
    case "alumni_announcement":
    case "alumni_event":
    case "alumni_opportunity":
    case "alumni_reply":
      return "MTU_SPACE";
    case "engagement":
    case "profile_reminder":
    case "posting_reminder":
    case "reengage_reminder":
      return "ENGAGEMENT";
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
