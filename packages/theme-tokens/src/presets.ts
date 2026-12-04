import type { ThemeTokens } from "./index";

export const THEME_PRESETS = ["fast_food", "desi_bbq", "cafe"] as const;
export type ThemePresetName = (typeof THEME_PRESETS)[number];

export type PresetBundle = {
  name: ThemePresetName;
  label: string;
  hint: string;
  light: ThemeTokens;
  dark: ThemeTokens;
  fontHeading: string;
  decorativeSlot: boolean;
};

const fontStack = {
  sans: "system-ui, 'Segoe UI', sans-serif",
  urdu: "'Noto Nastaliq Urdu', 'Jameel Noori Nastaleeq', system-ui, serif",
  rounded: "'Segoe UI', 'Trebuchet MS', system-ui, sans-serif",
  serif: "Georgia, 'Times New Roman', serif",
};

export const fastFoodPreset: PresetBundle = {
  name: "fast_food",
  label: "Fast food",
  hint: "Tez, garam, bold — red aur amber",
  fontHeading: fontStack.rounded,
  decorativeSlot: false,
  light: {
    colors: {
      primary: "#c2410c",
      primaryForeground: "#ffffff",
      secondary: "#fef3c7",
      background: "#fffbf5",
      foreground: "#1c1917",
      card: "#ffffff",
      cardForeground: "#1c1917",
      muted: "#f5f5f4",
      mutedForeground: "#57534e",
      accent: "#f59e0b",
      accentForeground: "#1c1917",
      border: "#e7e5e4",
      input: "#e7e5e4",
      ring: "#c2410c",
      destructive: "#b91c1c",
      destructiveForeground: "#ffffff",
    },
    radius: "1rem",
    fontSans: fontStack.rounded,
    fontHeading: fontStack.rounded,
  },
  dark: {
    colors: {
      primary: "#fb923c",
      primaryForeground: "#1c1917",
      secondary: "#292524",
      background: "#0c0a09",
      foreground: "#fafaf9",
      card: "#1c1917",
      cardForeground: "#fafaf9",
      muted: "#292524",
      mutedForeground: "#a8a29e",
      accent: "#f59e0b",
      accentForeground: "#1c1917",
      border: "#44403c",
      input: "#44403c",
      ring: "#fb923c",
      destructive: "#f87171",
      destructiveForeground: "#1c1917",
    },
    radius: "1rem",
    fontSans: fontStack.rounded,
    fontHeading: fontStack.rounded,
  },
};

export const desiBbqPreset: PresetBundle = {
  name: "desi_bbq",
  label: "Desi / BBQ",
  hint: "Charcoal, haldi aur deep green — raat ka mahol",
  fontHeading: fontStack.urdu,
  decorativeSlot: false,
  light: {
    colors: {
      primary: "#166534",
      primaryForeground: "#ffffff",
      secondary: "#fef9c3",
      background: "#fffdf7",
      foreground: "#1a1614",
      card: "#ffffff",
      cardForeground: "#1a1614",
      muted: "#f4f1ea",
      mutedForeground: "#57534e",
      accent: "#ca8a04",
      accentForeground: "#1a1614",
      border: "#e5e0d5",
      input: "#e5e0d5",
      ring: "#166534",
      destructive: "#b91c1c",
      destructiveForeground: "#ffffff",
    },
    radius: "0.5rem",
    fontSans: fontStack.urdu,
    fontHeading: fontStack.urdu,
  },
  dark: {
    colors: {
      primary: "#4ade80",
      primaryForeground: "#0a0a0a",
      secondary: "#292524",
      background: "#11100e",
      foreground: "#f7f3ea",
      card: "#1c1a17",
      cardForeground: "#f7f3ea",
      muted: "#292524",
      mutedForeground: "#b5ab9a",
      accent: "#facc15",
      accentForeground: "#11100e",
      border: "#3f3a33",
      input: "#3f3a33",
      ring: "#4ade80",
      destructive: "#f87171",
      destructiveForeground: "#0a0a0a",
    },
    radius: "0.5rem",
    fontSans: fontStack.urdu,
    fontHeading: fontStack.urdu,
  },
};

export const cafePreset: PresetBundle = {
  name: "cafe",
  label: "Cafe",
  hint: "Coffee brown, cream aur shaant serif",
  fontHeading: fontStack.serif,
  decorativeSlot: false,
  light: {
    colors: {
      primary: "#6b4423",
      primaryForeground: "#ffffff",
      secondary: "#f3ece1",
      background: "#fbf8f3",
      foreground: "#211b16",
      card: "#ffffff",
      cardForeground: "#211b16",
      muted: "#f2ece3",
      mutedForeground: "#5c5147",
      accent: "#a16207",
      accentForeground: "#ffffff",
      border: "#e3d9c9",
      input: "#e3d9c9",
      ring: "#6b4423",
      destructive: "#b91c1c",
      destructiveForeground: "#ffffff",
    },
    radius: "0.25rem",
    fontSans: fontStack.sans,
    fontHeading: fontStack.serif,
  },
  dark: {
    colors: {
      primary: "#d6b083",
      primaryForeground: "#1b1512",
      secondary: "#2a2320",
      background: "#151210",
      foreground: "#f5ece2",
      card: "#211b18",
      cardForeground: "#f5ece2",
      muted: "#2a2320",
      mutedForeground: "#b8a999",
      accent: "#e0b978",
      accentForeground: "#1b1512",
      border: "#3b322c",
      input: "#3b322c",
      ring: "#d6b083",
      destructive: "#f87171",
      destructiveForeground: "#1b1512",
    },
    radius: "0.25rem",
    fontSans: fontStack.sans,
    fontHeading: fontStack.serif,
  },
};

export const THEME_PRESET_BUNDLES: Record<ThemePresetName, PresetBundle> = {
  fast_food: fastFoodPreset,
  desi_bbq: desiBbqPreset,
  cafe: cafePreset,
};

export function isThemePreset(value: string): value is ThemePresetName {
  return (THEME_PRESETS as readonly string[]).includes(value);
}

export function presetTokens(name: string, mode: "light" | "dark" = "light"): ThemeTokens {
  const bundle = THEME_PRESET_BUNDLES[isThemePreset(name) ? name : "cafe"];
  return mode === "dark" ? bundle.dark : bundle.light;
}
