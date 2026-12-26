import { Check, Moon, Sun } from "lucide-react";
import { toast } from "sonner";
import THEMES from "@/lib/theme";
import { useThemeMode, useUiTheme } from "@/lib/themeMode";

export function ThemeSwitcher() {
  const { uiTheme, setUiTheme } = useUiTheme();
  const { mode, setMode } = useThemeMode();

  return (
    <div className="space-y-5">
      <div>
        <h3 className="font-display text-lg">Appearance</h3>
        <p className="text-sm text-muted-foreground mt-0.5">
          Choose Flick Classic, Studio, or Neubrutalism. Saved to your account automatically.
        </p>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        {THEMES.map((t) => {
          const active = uiTheme === t.id;
          const isStudio = t.id === "studio";
          const isNeo = t.id === "neubrutalism";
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
                className={`h-24 rounded-xl mb-3 p-3 flex items-end ${
                  isNeo
                    ? "bg-[#fffdf5] border-2 border-[#0a0a0a] shadow-[3px_3px_0_#0a0a0a]"
                    : isStudio
                      ? "bg-[#050907] border border-emerald-500/25"
                      : "bg-[#090a0c] border border-white/10"
                }`}
              >
                <span
                  className={
                    isNeo
                      ? "h-4 w-16 rounded-md border-2 border-[#0a0a0a]"
                      : "h-3 w-16 rounded-full"
                  }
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
