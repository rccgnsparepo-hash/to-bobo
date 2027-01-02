// Android notification channels. Created once at startup. No-op on web/iOS.
// MUST stay strictly synchronized with FlickNotificationChannels.java and src/server/notifyHandler.ts.
import { isNativePlatform } from "./platform";

export type ChannelId =
  | "messages_v2"
  | "calls_v2"
  | "social_v2"
  | "likes_v2"
  | "posts_v2"
  | "stories_v2"
  | "news_v2"
  | "music_v2"
  | "updates_v2"
  | "mtu_space_v2"
  | "account_v2"
  | "uploads"
  | "music_playback";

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
  { id: "messages_v2", name: "Messages", description: "Direct messages, group messages, replies, and reactions", importance: 5, vibration: true, sound: "flick_message.wav", visibility: 0, lights: true, lightColor: "#C5E863" },
  { id: "calls_v2",    name: "Calls",    description: "Incoming and missed voice or video calls", importance: 5, vibration: true, sound: "flick_call.mp3", visibility: 1, lights: true, lightColor: "#C5E863" },
  { id: "social_v2",   name: "Social Activity", description: "Follows and friend requests", importance: 4, vibration: true, sound: "flick_social.wav", visibility: 1, lights: true, lightColor: "#C5E863" },
  { id: "likes_v2",    name: "Likes & Reactions", description: "Likes and reactions on your posts, comments and stories", importance: 3, vibration: false, sound: "flick_social.wav", visibility: 1, lights: false },
  { id: "posts_v2",    name: "New Flicks & Replies", description: "Comments, replies, mentions and tags", importance: 4, vibration: true, sound: "flick_social.wav", visibility: 1, lights: true, lightColor: "#C5E863" },
  { id: "stories_v2",  name: "Stories",  description: "Story updates, mentions and replies", importance: 4, vibration: true, sound: "flick_social.wav", visibility: 1, lights: false },
  { id: "news_v2",     name: "News Wire & Discover", description: "Creator updates, breaking news and featured announcements", importance: 4, vibration: true, sound: "flick_notify.wav", visibility: 1, lights: true, lightColor: "#C5E863" },
  { id: "music_v2",    name: "Flick Music", description: "Artist releases, shared tracks and music activity", importance: 3, vibration: false, sound: "flick_notify.wav", visibility: 1, lights: false },
  { id: "updates_v2",  name: "Flick Updates", description: "New features, product updates and helpful reminders", importance: 3, vibration: false, sound: "flick_notify.wav", visibility: 1, lights: false },
  { id: "mtu_space_v2", name: "MTU Space & Alumni", description: "Campus discussions, alumni events, jobs and community alerts", importance: 4, vibration: true, sound: "flick_social.wav", visibility: 1, lights: true, lightColor: "#C5E863" },
  { id: "account_v2",  name: "Account & Security", description: "Important account updates and security alerts", importance: 4, vibration: false, sound: "flick_notify.wav", visibility: 1, lights: false },
  { id: "uploads",     name: "Background Uploads", description: "Progress and completion alerts for uploads", importance: 2, vibration: false, visibility: 0, lights: false },
  { id: "music_playback", name: "Flick Music Playback", description: "Persistent now-playing music controls", importance: 2, vibration: false, visibility: 1, lights: false },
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
          {
            id: "FLICK_MUSIC_CONTROLS",
            actions: [
              {
                id: "music_toggle",
                title: "Play / Pause",
                foreground: false,
              },
              {
                id: "music_next",
                title: "Next",
                foreground: false,
              },
              {
                id: "music_shuffle",
                title: "Shuffle",
                foreground: false,
              },
              {
                id: "music_stop",
                title: "Close",
                foreground: false,
              },
            ],
          },
        ],
      });
    } catch (e) {
      console.warn("[channels] failed to register DM/Music action types", e);
    }
  } catch (e) {
    console.warn("[channels] plugin unavailable", e);
  }
}
