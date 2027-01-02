import type { ChatBgMode } from "@/lib/chat/chatBackground";

interface ChatBackgroundProps {
  mode: ChatBgMode;
  customUrl?: string | null;
}

/**
 * Lightweight seamlessly repeating Flick Doodles SVG background.
 * Uses pure inline SVG `<pattern>` so it is crisp at any DPI, adds zero image network load,
 * adapts seamlessly to light and dark themes via `currentColor`, and keeps chat bubbles
 * highly readable.
 */
export function ChatBackground({ mode, customUrl }: ChatBackgroundProps) {
  if (mode === "plain") {
    return null;
  }

  if (mode === "custom" && customUrl) {
    return (
      <>
        <div
          className="absolute inset-0 bg-cover bg-center pointer-events-none z-0"
          style={{ backgroundImage: `url(${customUrl})` }}
          aria-hidden="true"
        />
        <div
          className="absolute inset-0 bg-black/45 backdrop-blur-[0.5px] pointer-events-none z-0"
          aria-hidden="true"
        />
      </>
    );
  }

  // Default: Original Flick Doodles pattern (subtle low-contrast vector line art)
  return (
    <div
      className="absolute inset-0 pointer-events-none z-0 overflow-hidden text-foreground opacity-[0.045] dark:opacity-[0.06]"
      aria-hidden="true"
    >
      <svg className="w-full h-full" xmlns="http://www.w3.org/2000/svg">
        <defs>
          <pattern
            id="flick-doodles-pattern"
            x="0"
            y="0"
            width="220"
            height="220"
            patternUnits="userSpaceOnUse"
          >
            {/* Chat bubble */}
            <path
              d="M22 28c0-6 5-10 12-10h18c7 0 12 4 12 10v10c0 6-5 10-12 10H41l-9 8 1-8c-6-1-11-4-11-10V28z"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.6"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            {/* Minimal dots inside bubble */}
            <circle cx="35" cy="33" r="1.4" fill="currentColor" />
            <circle cx="43" cy="33" r="1.4" fill="currentColor" />
            <circle cx="51" cy="33" r="1.4" fill="currentColor" />

            {/* Stylized Flick f mark */}
            <path
              d="M98 46V26c0-5 3-8 8-8h4M93 30h15"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.7"
              strokeLinecap="round"
            />

            {/* Music note */}
            <path
              d="M150 42V22l18-4v19M150 42a5 4 0 1 1-10 0 5 4 0 0 1 10 0zm18-5a5 4 0 1 1-10 0 5 4 0 0 1 10 0z"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.6"
              strokeLinecap="round"
              strokeLinejoin="round"
            />

            {/* Spark / flash */}
            <path
              d="M196 18l2.5 6.5 6.5 2.5-6.5 2.5-2.5 6.5-2.5-6.5-6.5-2.5 6.5-2.5z"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.4"
              strokeLinejoin="round"
            />

            {/* Camera / Flick frame */}
            <rect
              x="20"
              y="92"
              width="34"
              height="24"
              rx="6"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.6"
            />
            <circle cx="37" cy="104" r="5.5" fill="none" stroke="currentColor" strokeWidth="1.5" />
            <path d="M29 92l3-5h10l3 5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />

            {/* Headphones */}
            <path
              d="M84 114v-10a15 15 0 0 1 30 0v10M84 106h4a3 3 0 0 1 3 3v7a3 3 0 0 1-3 3h-4v-13zm30 0h-4a3 3 0 0 0-3 3v7a3 3 0 0 0 3 3h4v-13z"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.6"
              strokeLinecap="round"
              strokeLinejoin="round"
            />

            {/* Heart */}
            <path
              d="M162 118l-11-10a7 7 0 0 1 10-10l1 1 1-1a7 7 0 0 1 10 10z"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.6"
              strokeLinejoin="round"
            />

            {/* Mic / voice note */}
            <rect x="200" y="90" width="10" height="18" rx="5" fill="none" stroke="currentColor" strokeWidth="1.5" />
            <path d="M195 103a10 10 0 0 0 20 0M205 113v6" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />

            {/* Paper plane */}
            <path
              d="M28 168l28-12-10 28-6-10-12-6z"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.6"
              strokeLinejoin="round"
            />
            <path d="M40 174l16-18" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />

            {/* Campus graduation cap */}
            <path
              d="M90 166l19-9 19 9-19 9-19-9zm6 5v9c4 4 22 4 26 0v-9M128 166v14"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinecap="round"
              strokeLinejoin="round"
            />

            {/* Smile circle */}
            <circle cx="164" cy="170" r="14" fill="none" stroke="currentColor" strokeWidth="1.6" />
            <circle cx="159" cy="166" r="1.4" fill="currentColor" />
            <circle cx="169" cy="166" r="1.4" fill="currentColor" />
            <path d="M158 174c3 3 9 3 12 0" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />

            {/* Tiny sound wave */}
            <path
              d="M196 170v-5m5 9v-13m5 10v-7m5 5v-3"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.6"
              strokeLinecap="round"
            />

            {/* Small accents */}
            <circle cx="74" cy="70" r="2" fill="currentColor" />
            <circle cx="140" cy="72" r="1.8" fill="currentColor" />
            <circle cx="70" cy="144" r="1.8" fill="currentColor" />
            <circle cx="142" cy="142" r="2" fill="currentColor" />
            <path d="M126 18l4 4m0-4l-4 4" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
            <path d="M62 198l4 4m0-4l-4 4" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
            <path d="M178 198h6m-3-3v6" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
          </pattern>
        </defs>
        <rect width="100%" height="100%" fill="url(#flick-doodles-pattern)" />
      </svg>
    </div>
  );
}
