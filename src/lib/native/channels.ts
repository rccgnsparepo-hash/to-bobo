// Android notification channels. Created once at startup. No-op on web/iOS.
// MUST stay strictly synchronized with FlickNotificationChannels.java and supabase/functions/notify/index.ts.
import { isNativePlatform } from "./platform";

export type ChannelId =
  | "messages"
  | "calls"
  | "social"
  | "likes"
  | "posts"
  | "stories"
  | "news"
  | "account"
  | "uploads"
  | "typing";

const CHANNELS: Array<{
  id: ChannelId;
  name: string;
  description: string;
  importance: 2 | 3 | 4 | 5;
  vibration: boolean;
  sound?: string;
  visibility: -1 | 0 | 1;
  lights: boolean;
  lightColor?: string;
}> = [
  { id: "messages", name: "Messages", description: "Direct messages, replies, and reactions", importance: 5, vibration: true, visibility: 1, lights: true, lightColor: "#C5E863" },
  { id: "calls",    name: "Calls",    description: "Incoming and missed voice or video calls", importance: 5, vibration: true, visibility: 1, lights: true, lightColor: "#C5E863" },
  { id: "social",   name: "Social Activity", description: "Follows and friend requests", importance: 4, vibration: true, visibility: 1, lights: true, lightColor: "#C5E863" },
  { id: "likes",    name: "Likes",    description: "Likes and reactions on your posts, comments and stories", importance: 3, vibration: false, visibility: 1, lights: false },
  { id: "posts",    name: "Posts & Comments", description: "Comments, replies, mentions and tags", importance: 4, vibration: true, visibility: 1, lights: true, lightColor: "#C5E863" },
  { id: "stories",  name: "Stories",  description: "Story updates, mentions and replies", importance: 4, vibration: true, visibility: 1, lights: false },
  { id: "news",     name: "News Wire", description: "Breaking news and featured announcements", importance: 4, vibration: false, visibility: 1, lights: false },
  { id: "account",  name: "Account & Security", description: "Important account updates and security alerts", importance: 4, vibration: false, visibility: 1, lights: false },
  { id: "uploads",  name: "Background Uploads", description: "Progress and completion alerts for uploads", importance: 2, vibration: false, visibility: 0, lights: false },
  { id: "typing",   name: "Typing",   description: "In-app typing indicators", importance: 3, vibration: false, visibility: 1, lights: false },
];

let created = false;
export async function ensureNotificationChannels() {
  if (created || !isNativePlatform()) return;
  created = true;
  try {
    const { LocalNotifications } = await import("@capacitor/local-notifications");
    for (const ch of CHANNELS) {
      try {
        await LocalNotifications.createChannel({
          id: ch.id,
          name: ch.name,
          description: ch.description,
          importance: ch.importance,
          visibility: ch.visibility,
          vibration: ch.vibration,
          lights: ch.lights,
          lightColor: ch.lightColor,
          sound: ch.sound,
        });
      } catch (e) {
        console.warn("[channels] failed to create", ch.id, e);
      }
    }
    try {
      await LocalNotifications.registerActionTypes({
        types: [
          {
            id: "FLICK_DM_REPLY",
            actions: [
              {
                id: "reply",
                title: "Reply",
                input: true,
                inputButtonTitle: "Send",
                inputPlaceholder: "Reply on Flick…",
              },
              {
                id: "mark_read",
                title: "Mark read",
                foreground: false,
              },
            ],
          },
        ],
      });
    } catch (e) {
      console.warn("[channels] failed to register DM reply action type", e);
    }
  } catch (e) {
    console.warn("[channels] plugin unavailable", e);
  }
}
