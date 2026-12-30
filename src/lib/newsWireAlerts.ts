import { notify } from "@/lib/notify";
import { readAppPrefs } from "@/lib/appPrefs";

export type NewsWireAlertType = "breaking_news" | "creator_video" | "news_video";

export interface NewsWireAlertPayload {
  type: NewsWireAlertType;
  id: string;
  title: string;
  summary?: string;
  sourceLabel?: string;
  category?: string;
  creatorId?: string;
  creatorName?: string;
  url?: string;
  recipients?: string[];
}

/**
 * Independent News Wire notification dispatcher.
 * Uses dedicated categories & collapse keys so breaking alerts, followed creator videos,
 * and trending updates never mix with private DM/call notification flows or spam duplicates.
 */
export async function triggerNewsWireAlert(payload: NewsWireAlertPayload): Promise<boolean> {
  const prefs = readAppPrefs();
  if (!prefs.newsPopups) return false;
  if (payload.type === "breaking_news" && !prefs.newsBreakingAlerts) return false;
  if (payload.type === "creator_video" && !prefs.newsCreatorVideoAlerts) return false;
  if (payload.type === "news_video" && !prefs.newsTrendingAlerts) return false;

  const targetUrl = payload.url || `/news?tab=videos&video=${encodeURIComponent(payload.id)}`;
  const heading =
    payload.type === "breaking_news"
      ? "Breaking · News Wire"
      : payload.type === "creator_video"
        ? `${payload.creatorName || "Creator"} posted a new video`
        : "Trending on News Wire";

  await notify({
    kind: payload.type,
    title: heading,
    message: (payload.summary || payload.title).slice(0, 180),
    url: targetUrl,
    actor: payload.creatorId
      ? { id: payload.creatorId, display_name: payload.creatorName || payload.sourceLabel || "News Wire" }
      : { display_name: payload.sourceLabel || "Flick News Wire" },
    recipients: payload.recipients,
    data: {
      video_id: payload.id,
      video_category: payload.category || "news",
      source_label: payload.sourceLabel || "Flick News Wire",
      urgency: payload.type === "breaking_news" ? "breaking" : "standard",
      news_category: payload.category || "general",
    },
    dedupe_id: `nw-${payload.type}-${payload.id}`.slice(0, 96),
  });

  return true;
}
