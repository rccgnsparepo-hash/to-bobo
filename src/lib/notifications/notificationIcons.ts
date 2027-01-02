/**
 * Visual notification icon identity registry matching Android vector drawables
 * (`android/app/src/main/res/drawable/ic_notif_*.xml`).
 */

export interface NotificationVisualIdentity {
  androidDrawable: string;
  label: string;
  accentHex: string;
  badgeType:
    | "message"
    | "group"
    | "call_incoming"
    | "call_missed"
    | "like"
    | "comment"
    | "follow"
    | "story"
    | "mention"
    | "news"
    | "music"
    | "update"
    | "mtu"
    | "default";
}

export function getNotificationVisualIdentity(rawKind: string | null | undefined): NotificationVisualIdentity {
  const k = (rawKind || "").toLowerCase().trim();
  switch (k) {
    case "message":
    case "dm":
    case "direct_message":
    case "message_reply":
    case "message_reaction":
      return { androidDrawable: "ic_notif_message", label: "Message", accentHex: "#38BDF8", badgeType: "message" };
    case "group_message":
      return { androidDrawable: "ic_notif_group", label: "Group", accentHex: "#34D399", badgeType: "group" };
    case "call":
    case "call_invite":
    case "call_answered":
      return { androidDrawable: "ic_notif_call_incoming", label: "Call", accentHex: "#22C55E", badgeType: "call_incoming" };
    case "call_missed":
      return { androidDrawable: "ic_notif_call_missed", label: "Missed Call", accentHex: "#FB7185", badgeType: "call_missed" };
    case "like":
    case "like_comment":
    case "reaction":
      return { androidDrawable: "ic_notif_like", label: "Like", accentHex: "#F472B6", badgeType: "like" };
    case "comment":
    case "reply":
    case "post":
      return { androidDrawable: "ic_notif_comment", label: "Comment", accentHex: "#60A5FA", badgeType: "comment" };
    case "follow":
    case "friend_request":
      return { androidDrawable: "ic_notif_follow", label: "Follower", accentHex: "#A78BFA", badgeType: "follow" };
    case "story":
    case "story_reply":
    case "story_reaction":
    case "like_story":
      return { androidDrawable: "ic_notif_story", label: "Story", accentHex: "#22D3EE", badgeType: "story" };
    case "mention":
    case "tag":
    case "story_mention":
      return { androidDrawable: "ic_notif_mention", label: "Mention", accentHex: "#FACC15", badgeType: "mention" };
    case "news":
    case "news_wire":
    case "news_video":
    case "creator_video":
    case "breaking_news":
      return { androidDrawable: "ic_notif_news", label: "Discover", accentHex: "#FB923C", badgeType: "news" };
    case "music":
    case "music_release":
    case "artist_update":
      return { androidDrawable: "ic_notif_music", label: "Music", accentHex: "#C5E863", badgeType: "music" };
    case "product_update":
    case "feature_announcement":
    case "app_update":
    case "whats_new":
      return { androidDrawable: "ic_notif_update", label: "What's New", accentHex: "#C5E863", badgeType: "update" };
    case "mtu_space":
    case "alumni":
    case "alumni_announcement":
    case "alumni_event":
    case "alumni_opportunity":
    case "alumni_reply":
      return { androidDrawable: "ic_notif_mtu", label: "MTU Space", accentHex: "#818CF8", badgeType: "mtu" };
    default:
      return { androidDrawable: "ic_stat_onesignal_default", label: "Flick", accentHex: "#C5E863", badgeType: "default" };
  }
}
