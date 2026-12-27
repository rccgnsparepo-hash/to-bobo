import { Check, Moon, Sun } from "lucide-react";
import { toast } from "sonner";
import THEMES from "@/lib/theme";
import { useThemeMode, useUiTheme } from "@/lib/themeMode";
import {
  GraffitiArrowDecal,
  GraffitiLogo,
  GraffitiSprayCanDecal,
  ScrapbookLogo,
} from "@/components/theme/ThemeChrome";

export function ThemeSwitcher() {
  const { uiTheme, setUiTheme } = useUiTheme();
  const { mode, setMode } = useThemeMode();

  return (
    <div className="space-y-5">
      <div>
        <h3 className="font-display text-lg">Appearance</h3>
        <p className="text-sm text-muted-foreground mt-0.5">
          Choose Classic, Studio, Scrapbook, or Graffiti. Synced to your device and account.
        </p>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        {THEMES.map((t) => {
          const active = uiTheme === t.id;
          const isStudio = t.id === "studio";
          const isScrapbook = t.id === "scrapbook";
          const isGraffiti = t.id === "graffiti";
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => {
                setUiTheme(t.id, { autoMode: true });
                toast.success(`${t.name} theme enabled`);
              }}
              className={`rounded-2xl border p-3.5 text-left transition cursor-pointer ${
                active
                  ? "border-snap ring-2 ring-snap/30 bg-card"
                  : "border-border bg-card/50 hover:bg-card"
              }`}
            >
              <div
                className={`h-24 rounded-xl mb-3 p-3 flex items-end relative overflow-hidden ${
                  isScrapbook
                    ? "bg-[#f3ebdc] border border-[#d2c2a8] shadow-[0_2px_0_rgba(31,27,22,0.16)]"
                    : isGraffiti
                      ? "bg-[#111116] border-2 border-[#070709] shadow-[3px_3px_0_#ff3e9d]"
                      : isStudio
                        ? "bg-[#050907] border border-emerald-500/25"
                        : "bg-[#090a0c] border border-white/10"
                }`}
              >
                {isScrapbook && (
                  <>
                    <span className="absolute top-2 right-3 w-9 h-2.5 -rotate-6 rounded-[2px] bg-[#eab308]/80 border border-[#b45309]/25" />
                    <div className="absolute top-3 left-3 scale-[0.8] origin-left">
                      <ScrapbookLogo compact />
                    </div>
                  </>
                )}
                {isGraffiti && (
                  <>
                    <span className="absolute -top-4 -left-4 w-20 h-20 rounded-full bg-[#ff6a1a]/30 blur-xl" />
                    <span className="absolute -top-4 right-0 w-20 h-20 rounded-full bg-[#ff3e9d]/30 blur-xl" />
                    <GraffitiArrowDecal className="absolute top-1 right-1 w-9 h-6 rotate-12 opacity-90" />
                    <GraffitiSprayCanDecal className="absolute -bottom-2 right-1 w-7 h-10 -rotate-12 opacity-95" />
                    <div className="absolute top-4 left-3 scale-[0.76] origin-left z-10">
                      <GraffitiLogo compact />
                    </div>
                  </>
                )}
                <span
                  className="relative z-10 h-3 w-16 rounded-full shadow-sm"
                  style={{ background: t.accentGradient || t.accentHex }}
                />
              </div>
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="font-semibold text-sm text-foreground">{t.name}</div>
                  <div className="text-xs text-muted-foreground mt-0.5">{t.tagline}</div>
                </div>
                {active && <Check className="w-4 h-4 text-snap shrink-0 mt-0.5" />}
              </div>
            </button>
          );
        })}
      </div>

      <div className="grid grid-cols-2 gap-3">
        <button
          type="button"
          onClick={() => setMode("dark")}
          className={`rounded-2xl border p-3 flex items-center justify-between gap-2 transition cursor-pointer ${
            mode === "dark" ? "border-snap ring-2 ring-snap/30 bg-card" : "border-border bg-card/50"
          }`}
        >
          <span className="flex items-center gap-2 text-sm font-semibold">
            <Moon className="w-4 h-4 text-snap" /> Dark
          </span>
          {mode === "dark" && <Check className="w-4 h-4 text-snap" />}
        </button>
        <button
          type="button"
          onClick={() => setMode("light")}
          className={`rounded-2xl border p-3 flex items-center justify-between gap-2 transition cursor-pointer ${
            mode === "light" ? "border-snap ring-2 ring-snap/30 bg-card" : "border-border bg-card/50"
          }`}
        >
          <span className="flex items-center gap-2 text-sm font-semibold">
            <Sun className="w-4 h-4 text-snap" /> Light
          </span>
          {mode === "light" && <Check className="w-4 h-4 text-snap" />}
        </button>
      </div>
    </div>
  );
}

export default ThemeSwitcher;
