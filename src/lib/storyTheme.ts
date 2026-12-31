import { useMemo } from "react";
import { useThemeMode, useUiTheme, type ThemeMode, type UiTheme } from "@/lib/themeMode";

export type StoryColorGradeId = "none" | "theme" | "vivid" | "mono";

export interface StoryThemePalette {
  uiTheme: UiTheme;
  mode: ThemeMode;
  label: string;
  accentHex: string;
  accentForegroundHex: string;
  accentGradient: string;
  backdropStyle: React.CSSProperties;
  topScrimStyle: React.CSSProperties;
  bottomScrimStyle: React.CSSProperties;
  surfaceBg: string;
  surfaceBorder: string;
  surfaceText: string;
  surfaceMutedText: string;
  pillBg: string;
  pillText: string;
  pillBorder: string;
  ctaStyle: React.CSSProperties;
  progressFillStyle: React.CSSProperties;
  cropHandleColor: string;
  themeGradeLabel: string;
  themeGradeCssFilter: string;
  drawColors: string[];
}

export function getStoryThemePalette(uiTheme: UiTheme, mode: ThemeMode): StoryThemePalette {
  const isLight = mode === "light";

  if (uiTheme === "studio") {
    return {
      uiTheme,
      mode,
      label: "Studio",
      accentHex: isLight ? "#047857" : "#10B981",
      accentForegroundHex: "#FFFFFF",
      accentGradient: isLight
        ? "linear-gradient(135deg, #064E3B 0%, #047857 52%, #059669 100%)"
        : "linear-gradient(135deg, #065F46 0%, #10B981 55%, #34D399 100%)",
      backdropStyle: isLight
        ? {
            backgroundColor: "#e6efe9",
            backgroundImage:
              "radial-gradient(620px circle at 15% 12%, rgba(4,120,87,0.16), transparent 62%), radial-gradient(620px circle at 85% 88%, rgba(16,185,129,0.18), transparent 62%)",
          }
        : {
            backgroundColor: "#040806",
            backgroundImage:
              "radial-gradient(620px circle at 18% 12%, rgba(16,185,129,0.18), transparent 60%), radial-gradient(620px circle at 84% 88%, rgba(6,78,59,0.34), transparent 62%)",
          },
      topScrimStyle: {
        background: isLight
          ? "linear-gradient(to bottom, rgba(6,30,18,0.68), rgba(6,30,18,0.28) 65%, transparent)"
          : "linear-gradient(to bottom, rgba(4,10,7,0.86), rgba(4,10,7,0.4) 65%, transparent)",
      },
      bottomScrimStyle: {
        background: isLight
          ? "linear-gradient(to top, rgba(6,30,18,0.82), rgba(6,30,18,0.42) 65%, transparent)"
          : "linear-gradient(to top, rgba(4,10,7,0.92), rgba(4,10,7,0.52) 65%, transparent)",
      },
      surfaceBg: isLight ? "rgba(247, 251, 248, 0.96)" : "rgba(10, 22, 16, 0.94)",
      surfaceBorder: isLight ? "rgba(4, 120, 87, 0.22)" : "rgba(52, 211, 153, 0.22)",
      surfaceText: isLight ? "#0b1f16" : "#eef7f2",
      surfaceMutedText: isLight ? "#4c6457" : "#8ea899",
      pillBg: isLight ? "rgba(255, 255, 255, 0.88)" : "rgba(12, 26, 19, 0.82)",
      pillText: isLight ? "#0b1f16" : "#eef7f2",
      pillBorder: isLight ? "rgba(4, 120, 87, 0.26)" : "rgba(52, 211, 153, 0.24)",
      ctaStyle: {
        background: isLight
          ? "linear-gradient(135deg, #064E3B 0%, #047857 52%, #059669 100%)"
          : "linear-gradient(135deg, #065F46 0%, #10B981 55%, #34D399 100%)",
        color: "#ffffff",
        boxShadow: "0 8px 24px -6px rgba(16, 185, 129, 0.55)",
      },
      progressFillStyle: {
        background: "linear-gradient(90deg, #047857 0%, #10B981 55%, #6EE7B7 100%)",
      },
      cropHandleColor: "#34D399",
      themeGradeLabel: "Emerald Cine",
      themeGradeCssFilter: "contrast(1.06) saturate(1.12) brightness(0.98) hue-rotate(-6deg)",
      drawColors: ["#FFFFFF", "#34D399", "#10B981", "#A7F3D0", "#FBBF24", "#F43F5E", "#38BDF8", "#050907"],
    };
  }

  if (uiTheme === "scrapbook") {
    return {
      uiTheme,
      mode,
      label: "Scrapbook",
      accentHex: isLight ? "#1D4ED8" : "#60A5FA",
      accentForegroundHex: isLight ? "#FFFFFF" : "#0B1224",
      accentGradient: isLight
        ? "linear-gradient(135deg, #1D4ED8 0%, #E85A4F 58%, #EAB308 100%)"
        : "linear-gradient(135deg, #60A5FA 0%, #FF7A6B 58%, #F5C451 100%)",
      backdropStyle: isLight
        ? {
            backgroundColor: "#efe4d1",
            backgroundImage:
              "radial-gradient(620px circle at 14% 12%, rgba(29,78,216,0.14), transparent 60%), radial-gradient(620px circle at 88% 85%, rgba(232,90,79,0.16), transparent 60%)",
          }
        : {
            backgroundColor: "#14100d",
            backgroundImage:
              "radial-gradient(620px circle at 14% 12%, rgba(96,165,250,0.14), transparent 60%), radial-gradient(620px circle at 88% 85%, rgba(245,196,81,0.13), transparent 60%)",
          },
      topScrimStyle: {
        background: isLight
          ? "linear-gradient(to bottom, rgba(31,27,22,0.72), rgba(31,27,22,0.3) 65%, transparent)"
          : "linear-gradient(to bottom, rgba(20,16,13,0.88), rgba(20,16,13,0.42) 65%, transparent)",
      },
      bottomScrimStyle: {
        background: isLight
          ? "linear-gradient(to top, rgba(31,27,22,0.82), rgba(31,27,22,0.42) 65%, transparent)"
          : "linear-gradient(to top, rgba(20,16,13,0.92), rgba(20,16,13,0.52) 65%, transparent)",
      },
      surfaceBg: isLight ? "rgba(255, 253, 248, 0.97)" : "rgba(32, 26, 21, 0.96)",
      surfaceBorder: isLight ? "rgba(210, 194, 168, 0.9)" : "rgba(196, 181, 160, 0.25)",
      surfaceText: isLight ? "#1f1b16" : "#f7efe3",
      surfaceMutedText: isLight ? "#5a4f42" : "#c4b5a0",
      pillBg: isLight ? "rgba(255, 253, 248, 0.92)" : "rgba(38, 31, 25, 0.88)",
      pillText: isLight ? "#1f1b16" : "#f7efe3",
      pillBorder: isLight ? "rgba(31, 27, 22, 0.22)" : "rgba(245, 196, 81, 0.28)",
      ctaStyle: isLight
        ? {
            background: "linear-gradient(135deg, #1D4ED8 0%, #E85A4F 100%)",
            color: "#ffffff",
            boxShadow: "0 8px 22px -6px rgba(29, 78, 216, 0.48)",
          }
        : {
            background: "linear-gradient(135deg, #60A5FA 0%, #F5C451 100%)",
            color: "#14100d",
            boxShadow: "0 8px 22px -6px rgba(96, 165, 250, 0.45)",
          },
      progressFillStyle: {
        background: isLight
          ? "linear-gradient(90deg, #1D4ED8 0%, #E85A4F 55%, #EAB308 100%)"
          : "linear-gradient(90deg, #60A5FA 0%, #FF7A6B 55%, #F5C451 100%)",
      },
      cropHandleColor: isLight ? "#EAB308" : "#F5C451",
      themeGradeLabel: "Warm Kraft Film",
      themeGradeCssFilter: "sepia(0.18) contrast(1.06) saturate(1.12) brightness(1.02)",
      drawColors: ["#FFFFFF", "#1D4ED8", "#E85A4F", "#EAB308", "#0F766E", "#60A5FA", "#1F1B16", "#F7EFE3"],
    };
  }

  if (uiTheme === "graffiti") {
    return {
      uiTheme,
      mode,
      label: "Graffiti",
      accentHex: isLight ? "#16A34A" : "#84F526",
      accentForegroundHex: isLight ? "#FFFFFF" : "#070709",
      accentGradient: isLight
        ? "linear-gradient(135deg, #FF6A1A 0%, #FF3E9D 52%, #16A34A 100%)"
        : "linear-gradient(135deg, #FF6A1A 0%, #FF3E9D 50%, #84F526 100%)",
      backdropStyle: isLight
        ? {
            backgroundColor: "#f5e6ee",
            backgroundImage:
              "radial-gradient(560px circle at 10% 8%, rgba(255,62,157,0.22), transparent 60%), radial-gradient(600px circle at 92% 90%, rgba(255,106,26,0.18), transparent 60%), radial-gradient(520px circle at 50% 50%, rgba(22,163,74,0.12), transparent 65%)",
          }
        : {
            backgroundColor: "#0c0c11",
            backgroundImage:
              "radial-gradient(560px circle at 10% 8%, rgba(255,106,26,0.2), transparent 60%), radial-gradient(600px circle at 92% 16%, rgba(255,62,157,0.2), transparent 58%), radial-gradient(560px circle at 78% 90%, rgba(132,245,38,0.16), transparent 60%)",
          },
      topScrimStyle: {
        background: "linear-gradient(to bottom, rgba(7,7,11,0.84), rgba(7,7,11,0.36) 65%, transparent)",
      },
      bottomScrimStyle: {
        background: "linear-gradient(to top, rgba(7,7,11,0.92), rgba(7,7,11,0.48) 65%, transparent)",
      },
      surfaceBg: isLight ? "rgba(255, 255, 255, 0.97)" : "rgba(22, 22, 30, 0.96)",
      surfaceBorder: isLight ? "rgba(18, 18, 22, 0.85)" : "rgba(255, 62, 157, 0.35)",
      surfaceText: isLight ? "#121216" : "#f8f8fc",
      surfaceMutedText: isLight ? "#4c4450" : "#b4b4c6",
      pillBg: isLight ? "rgba(255, 255, 255, 0.92)" : "rgba(24, 24, 34, 0.9)",
      pillText: isLight ? "#121216" : "#f8f8fc",
      pillBorder: isLight ? "rgba(18, 18, 22, 0.65)" : "rgba(132, 245, 38, 0.35)",
      ctaStyle: {
        background: "linear-gradient(135deg, #FF6A1A 0%, #FF3E9D 50%, #84F526 100%)",
        color: "#070709",
        boxShadow: "0 6px 24px -4px rgba(255, 62, 157, 0.52)",
      },
      progressFillStyle: {
        background: "linear-gradient(90deg, #FF6A1A 0%, #FF3E9D 50%, #84F526 100%)",
      },
      cropHandleColor: "#FF3E9D",
      themeGradeLabel: "Spray Pop",
      themeGradeCssFilter: "contrast(1.16) saturate(1.32) brightness(1.02)",
      drawColors: ["#FFFFFF", "#84F526", "#FF3E9D", "#FF6A1A", "#22D3EE", "#FACC15", "#A855F7", "#070709"],
    };
  }

  // Default: Flick Classic (Obsidian Lime / Daylight Lime)
  return {
    uiTheme: "classic",
    mode,
    label: "Flick Classic",
    accentHex: isLight ? "#65A30D" : "#C5E863",
    accentForegroundHex: isLight ? "#FFFFFF" : "#090A0C",
    accentGradient: isLight
      ? "linear-gradient(135deg, #65A30D 0%, #0EA5E9 100%)"
      : "linear-gradient(135deg, #C5E863 0%, #34D399 52%, #8B5CF6 100%)",
    backdropStyle: isLight
      ? {
          backgroundColor: "#f1f5f9",
          backgroundImage:
            "radial-gradient(620px circle at 16% 10%, rgba(101,163,13,0.14), transparent 60%), radial-gradient(620px circle at 84% 88%, rgba(56,189,248,0.12), transparent 60%)",
        }
      : {
          backgroundColor: "#060709",
          backgroundImage:
            "radial-gradient(620px circle at 16% 10%, rgba(197,232,99,0.12), transparent 60%), radial-gradient(620px circle at 84% 88%, rgba(139,92,246,0.14), transparent 60%)",
        },
    topScrimStyle: {
      background: isLight
        ? "linear-gradient(to bottom, rgba(15,23,42,0.68), rgba(15,23,42,0.28) 65%, transparent)"
        : "linear-gradient(to bottom, rgba(5,6,9,0.86), rgba(5,6,9,0.38) 65%, transparent)",
    },
    bottomScrimStyle: {
      background: isLight
        ? "linear-gradient(to top, rgba(15,23,42,0.8), rgba(15,23,42,0.4) 65%, transparent)"
        : "linear-gradient(to top, rgba(5,6,9,0.92), rgba(5,6,9,0.5) 65%, transparent)",
    },
    surfaceBg: isLight ? "rgba(255, 255, 255, 0.96)" : "rgba(17, 19, 24, 0.95)",
    surfaceBorder: isLight ? "rgba(15, 23, 42, 0.14)" : "rgba(255, 255, 255, 0.15)",
    surfaceText: isLight ? "#0f172a" : "#ffffff",
    surfaceMutedText: isLight ? "#64748b" : "#94a3b8",
    pillBg: isLight ? "rgba(255, 255, 255, 0.9)" : "rgba(20, 22, 28, 0.88)",
    pillText: isLight ? "#0f172a" : "#ffffff",
    pillBorder: isLight ? "rgba(15, 23, 42, 0.16)" : "rgba(255, 255, 255, 0.16)",
    ctaStyle: isLight
      ? {
          background: "#65A30D",
          color: "#ffffff",
          boxShadow: "0 8px 22px -6px rgba(101, 163, 13, 0.45)",
        }
      : {
          background: "linear-gradient(135deg, #C5E863 0%, #34D399 100%)",
          color: "#090a0c",
          boxShadow: "0 8px 24px -6px rgba(197, 232, 99, 0.42)",
        },
    progressFillStyle: {
      background: isLight
        ? "linear-gradient(90deg, #65A30D 0%, #22C55E 100%)"
        : "linear-gradient(90deg, #C5E863 0%, #34D399 55%, #8B5CF6 100%)",
    },
    cropHandleColor: isLight ? "#65A30D" : "#C5E863",
    themeGradeLabel: isLight ? "Daylight Crisp" : "Noir Lime",
    themeGradeCssFilter: isLight
      ? "contrast(1.06) saturate(1.1) brightness(1.02)"
      : "contrast(1.1) saturate(1.08) brightness(0.95)",
    drawColors: ["#FFFFFF", "#C5E863", "#34D399", "#38BDF8", "#F59E0B", "#EF4444", "#8B5CF6", "#090A0C"],
  };
}

export function getStoryGradeCssFilter(
  grade: StoryColorGradeId,
  palette: StoryThemePalette
): string {
  switch (grade) {
    case "theme":
      return palette.themeGradeCssFilter;
    case "vivid":
      return "contrast(1.12) saturate(1.28) brightness(1.02)";
    case "mono":
      return "grayscale(1) contrast(1.18) brightness(0.98)";
    default:
      return "none";
  }
}

export function useStoryThemePalette(): StoryThemePalette {
  const { uiTheme } = useUiTheme();
  const { mode } = useThemeMode();
  return useMemo(() => getStoryThemePalette(uiTheme, mode), [uiTheme, mode]);
}
