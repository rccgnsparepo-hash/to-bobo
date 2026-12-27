/**
 * Reusable vector street-art decals, graffiti throw-up branding, and scrapbook
 * cutout/tape UI accents so Graffiti and Scrapbook genuinely reshape Flick's
 * visual personality, typography, and layout (just like Studio does).
 */

export function GraffitiCrownDecal({ className = "w-5 h-4" }: { className?: string }) {
  return (
    <svg viewBox="0 0 40 28" fill="none" className={className} aria-hidden="true">
      <path
        d="M4 22L2 6L13 14L20 3L27 14L38 6L36 22C36 23.6 34.6 25 33 25H7C5.4 25 4 23.6 4 22Z"
        fill="#FF6A1A"
        stroke="#0A0A0C"
        strokeWidth="2.8"
        strokeLinejoin="round"
      />
      <circle cx="2" cy="5.5" r="2.2" fill="#84F526" stroke="#0A0A0C" strokeWidth="1.6" />
      <circle cx="20" cy="3" r="2.4" fill="#FF3E9D" stroke="#0A0A0C" strokeWidth="1.6" />
      <circle cx="38" cy="5.5" r="2.2" fill="#84F526" stroke="#0A0A0C" strokeWidth="1.6" />
    </svg>
  );
}

export function GraffitiSprayCanDecal({ className = "w-10 h-14" }: { className?: string }) {
  return (
    <svg viewBox="0 0 64 90" fill="none" className={className} aria-hidden="true">
      {/* Spray mist burst */}
      <circle cx="48" cy="12" r="2.5" fill="#84F526" />
      <circle cx="55" cy="6" r="3" fill="#FF3E9D" />
      <circle cx="58" cy="16" r="2" fill="#FF6A1A" />
      <circle cx="44" cy="5" r="1.8" fill="#FF6A1A" />
      {/* Nozzle cap */}
      <rect x="23" y="8" width="12" height="9" rx="2" fill="#FF3E9D" stroke="#0A0A0C" strokeWidth="2.8" />
      <circle cx="33" cy="12" r="1.6" fill="#0A0A0C" />
      {/* Dome */}
      <path d="M14 29C14 20 20 17 29 17C38 17 44 20 44 29H14Z" fill="#E5E7EB" stroke="#0A0A0C" strokeWidth="2.8" strokeLinejoin="round" />
      {/* Body */}
      <rect x="12" y="29" width="34" height="52" rx="5" fill="#FF3E9D" stroke="#0A0A0C" strokeWidth="3" />
      {/* Dripping lime band */}
      <path
        d="M13 42H45V55C45 55 41 62 39 56C37 51 35 66 32 61C29 56 27 52 24 58C21 63 18 53 13 55V42Z"
        fill="#84F526"
        stroke="#0A0A0C"
        strokeWidth="2.4"
        strokeLinejoin="round"
      />
      {/* Highlight slash */}
      <path d="M19 34V74" stroke="#FFFFFF" strokeOpacity="0.45" strokeWidth="3" strokeLinecap="round" />
    </svg>
  );
}

export function GraffitiArrowDecal({ className = "w-14 h-10" }: { className?: string }) {
  return (
    <svg viewBox="0 0 96 64" fill="none" className={className} aria-hidden="true">
      <path
        d="M8 48C22 14 40 52 58 24C64 14 70 16 74 22L86 14L82 40L64 36L69 29C58 46 38 66 20 38C15 30 12 40 8 48Z"
        fill="#FF6A1A"
        stroke="#0A0A0C"
        strokeWidth="3.2"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function GraffitiLogo({ compact = false }: { compact?: boolean }) {
  return (
    <span className="relative inline-flex items-center select-none pr-1">
      <GraffitiCrownDecal
        className={`absolute -top-3 -left-1.5 -rotate-12 z-10 pointer-events-none ${
          compact ? "w-5 h-3.5" : "w-6 h-4"
        }`}
      />
      <span
        className={`graffiti-logo-text leading-none tracking-tight inline-block ${
          compact ? "text-[26px]" : "text-[34px]"
        }`}
      >
        flick
      </span>
      <span
        className={`graffiti-logo-bang font-black leading-none inline-block ml-0.5 ${
          compact ? "text-[24px]" : "text-[30px]"
        }`}
      >
        !
      </span>
    </span>
  );
}

export function ScrapbookLogo({ compact = false }: { compact?: boolean }) {
  const letters = [
    { ch: "f", bg: "#1d4ed8", color: "#ffffff", rot: "-4deg" },
    { ch: "l", bg: "#fffdf8", color: "#1f1b16", rot: "3deg" },
    { ch: "i", bg: "#eab308", color: "#1f1b16", rot: "-3deg" },
    { ch: "c", bg: "#e85a4f", color: "#ffffff", rot: "4deg" },
    { ch: "k", bg: "#0f766e", color: "#ffffff", rot: "-2deg" },
  ];
  return (
    <span className="inline-flex items-center gap-[2px] select-none py-0.5" aria-label="flick">
      {letters.map((item) => (
        <span
          key={item.ch}
          style={{
            backgroundColor: item.bg,
            color: item.color,
            transform: `rotate(${item.rot})`,
          }}
          className={`inline-grid place-items-center font-extrabold rounded-[4px] border border-[#1f1b16]/35 shadow-[1.5px_2px_0_rgba(31,27,22,0.22)] leading-none ${
            compact ? "w-[22px] h-[26px] text-[17px]" : "w-[26px] h-[31px] text-[20px]"
          }`}
        >
          {item.ch}
        </span>
      ))}
    </span>
  );
}

/**
 * Ambient low-opacity street-art wall decals mounted behind the Graffiti UI
 * viewport. Pointer-events disabled so scrolling and clicking are untouched.
 */
export function GraffitiWallBackdrop() {
  return (
    <div className="pointer-events-none absolute inset-0 overflow-hidden z-0" aria-hidden="true">
      {/* Top-right chunky arrow */}
      <GraffitiArrowDecal className="absolute top-16 -right-4 w-32 h-22 opacity-[0.22] rotate-12" />
      {/* Bottom-left spray can */}
      <GraffitiSprayCanDecal className="hidden md:block absolute bottom-8 left-4 w-20 h-28 opacity-[0.18] -rotate-12" />
      {/* Faint background wildstyle wordmark */}
      <span className="graffiti-wall-watermark absolute bottom-16 right-4 text-[76px] md:text-[120px] leading-none select-none opacity-[0.07] -rotate-6">
        FLICK
      </span>
      {/* Spray paint dot clusters */}
      <span className="absolute top-28 left-[14%] w-2.5 h-2.5 rounded-full bg-[#ff3e9d]/35" />
      <span className="absolute top-32 left-[16%] w-1.5 h-1.5 rounded-full bg-[#84f526]/40" />
      <span className="absolute top-24 left-[17%] w-1.5 h-1.5 rounded-full bg-[#ff6a1a]/35" />
      <span className="absolute bottom-36 right-[18%] w-3 h-3 rounded-full bg-[#84f526]/28" />
      <span className="absolute bottom-40 right-[15%] w-1.5 h-1.5 rounded-full bg-[#ff3e9d]/35" />
    </div>
  );
}
