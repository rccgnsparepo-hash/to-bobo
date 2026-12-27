import { setUiTheme, getUiTheme, type UiTheme } from "@/lib/themeMode";

export type Theme = {
  id: UiTheme;
  name: string;
  tagline: string;
  description: string;
  defaultMode: "dark" | "light";
  accentHex: string;
  accentGradient?: string;
};

export const THEMES: Theme[] = [
  {
    id: "classic",
    name: "Flick Classic",
    tagline: "Noir Lime Flicks Timeline",
    description: "Sharp obsidian-lime editorial timeline for Flicks, Flickers, and who you're Flicking.",
    defaultMode: "dark",
    accentHex: "#C5E863",
  },
  {
    id: "studio",
    name: "Studio",
    tagline: "Emerald Gallery for Flickers",
    description: "Deep forest-green & obsidian sidebar with your Flicks, Flickers, and Flicking card plus multi-column gallery.",
    defaultMode: "dark",
    accentHex: "#10B981",
    accentGradient: "linear-gradient(135deg, #064E3B 0%, #047857 52%, #10B981 100%)",
  },
  {
    id: "scrapbook",
    name: "Scrapbook",
    tagline: "Warm Kraft Paper & Cobalt Ink",
    description: "Layered paper cutouts, lined notebook texture, masking-tape mustard & coral sticker accents.",
    defaultMode: "light",
    accentHex: "#1D4ED8",
    accentGradient: "linear-gradient(135deg, #1D4ED8 0%, #E85A4F 58%, #EAB308 100%)",
  },
  {
    id: "graffiti",
    name: "Graffiti",
    tagline: "Asphalt Wall & Spray-Paint Pop",
    description: "Street-poster energy with electric acid lime, hot pink, and safety orange graded over crisp charcoal.",
    defaultMode: "dark",
    accentHex: "#84F526",
    accentGradient: "linear-gradient(135deg, #FF6A1A 0%, #FF3E9D 50%, #84F526 100%)",
  },
];

export function applyThemeById(id: string) {
  const theme = THEMES.find((t) => t.id === id) ?? THEMES[0];
  setUiTheme(theme.id, { autoMode: true });
  window.dispatchEvent(new CustomEvent("flick:theme-changed", { detail: { theme: theme.id } }));
}

export function getStoredThemeId(): UiTheme {
  return getUiTheme();
}

export function applyTheme(theme: Theme) {
  setUiTheme(theme.id, { autoMode: true });
}

export default THEMES;
