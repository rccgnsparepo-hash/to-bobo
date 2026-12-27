import { useEffect } from "react";
import { useLocation } from "react-router-dom";
import { getAppOrigin } from "@/lib/appLinks";

interface RouteSeo {
  title: string;
  description: string;
}

const DEFAULT_SEO: RouteSeo = {
  title: "Flick — Fast Social Feed, Stories, Live Spaces & Chats",
  description:
    "Share flicks, ephemeral stories, live video spaces, and real-time disappearing chats. Discover nearby events and verify posts with Flick.",
};

const ROUTE_SEO: Array<{ match: (path: string) => boolean; seo: RouteSeo }> = [
  {
    match: (p) => p === "/",
    seo: DEFAULT_SEO,
  },
  {
    match: (p) => p.startsWith("/hub"),
    seo: {
      title: "Flick Hub — Spaces, FYOP, Games & Creator Tools",
      description:
        "Browse all Flick spaces, FYOP pattern intelligence, call history, games, anonymous vault, and creator tools in one clean Hub.",
    },
  },
  {
    match: (p) => p.startsWith("/explore"),
    seo: {
      title: "Explore & FYOP Pattern Finder — Flick",
      description:
        "Discover trending flicks, creators, live web intelligence, and nearby hangouts with Flick Explore and FYOP pattern search.",
    },
  },
  {
    match: (p) => p.startsWith("/messages"),
    seo: {
      title: "Messages & Calls — Flick",
      description:
        "Send real-time disappearing chats, voice notes, snaps, and audio/video calls with online presence on Flick.",
    },
  },
  {
    match: (p) => p.startsWith("/space") || p.startsWith("/live") || p.startsWith("/rooms"),
    seo: {
      title: "Live Spaces & Audio Rooms — Flick",
      description:
        "Go live in full widescreen, share your screen, join group audio rooms, and interact in real time on Flick Spaces.",
    },
  },
  {
    match: (p) => p.startsWith("/profile") || p.startsWith("/u/"),
    seo: {
      title: "Profile — Flick",
      description:
        "View flicks, reels, saved posts, mutual flickers, and live location activity on Flick.",
    },
  },
  {
    match: (p) => p.startsWith("/creator"),
    seo: {
      title: "About the Creator — Flick",
      description:
        "Learn the vision, engineering story, and roadmap behind Flick — built for fast moments and authentic community.",
    },
  },
  {
    match: (p) => p.startsWith("/challenges"),
    seo: {
      title: "Arena & Challenges — Flick",
      description:
        "Compete in creative challenges, climb the Flick leaderboard, and duel friends in real time.",
    },
  },
  {
    match: (p) => p.startsWith("/games"),
    seo: {
      title: "Flick Games — Play Fast Mini-Games",
      description:
        "Play quick, interactive mini-games directly inside Flick and share high scores with your flickers.",
    },
  },
  {
    match: (p) => p.startsWith("/anonymous"),
    seo: {
      title: "Anonymous Drops — Flick",
      description:
        "Send and discover anonymous notes and questions safely on Flick.",
    },
  },
  {
    match: (p) => p.startsWith("/post/") || p.startsWith("/flick/"),
    seo: {
      title: "Flick Post & Data Tree — Flick",
      description:
        "Inspect comments, reactions, metadata data tree, and open-web origin sightings on this Flick post.",
    },
  },
  {
    match: (p) => p.startsWith("/auth"),
    seo: {
      title: "Sign In or Join — Flick",
      description:
        "Create your Flick account to share flicks, stories, live spaces, and disappearing chats in real time.",
    },
  },
];

function upsertMeta(attr: "name" | "property", key: string, content: string) {
  let el = document.querySelector(`meta[${attr}="${key}"]`);
  if (!el) {
    el = document.createElement("meta");
    el.setAttribute(attr, key);
    document.head.appendChild(el);
  }
  el.setAttribute("content", content);
}

export function SeoManager() {
  const { pathname } = useLocation();

  useEffect(() => {
    const found = ROUTE_SEO.find((entry) => entry.match(pathname))?.seo ?? DEFAULT_SEO;
    document.title = found.title;
    upsertMeta("name", "description", found.description);
    upsertMeta("property", "og:title", found.title);
    upsertMeta("property", "og:description", found.description);
    upsertMeta("name", "twitter:title", found.title);
    upsertMeta("name", "twitter:description", found.description);

    const canonicalUrl = `${getAppOrigin()}${window.location.pathname}`;
    upsertMeta("property", "og:url", canonicalUrl);
    let canonicalLink = document.querySelector('link[rel="canonical"]');
    if (!canonicalLink) {
      canonicalLink = document.createElement("link");
      canonicalLink.setAttribute("rel", "canonical");
      document.head.appendChild(canonicalLink);
    }
    canonicalLink.setAttribute("href", canonicalUrl);
  }, [pathname]);

  return null;
}
