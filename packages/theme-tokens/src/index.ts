import { z } from "zod";

export const themeTokensSchema = z.object({
  colors: z.object({
    primary: z.string(),
    primaryForeground: z.string(),
    secondary: z.string(),
    background: z.string(),
    foreground: z.string(),
    card: z.string(),
    cardForeground: z.string(),
    muted: z.string(),
    mutedForeground: z.string(),
    accent: z.string(),
    accentForeground: z.string(),
    border: z.string(),
    input: z.string(),
    ring: z.string(),
    destructive: z.string(),
    destructiveForeground: z.string(),
  }),
  radius: z.string(),
  fontSans: z.string(),
  fontHeading: z.string().optional(),
});

export type ThemeTokens = z.infer<typeof themeTokensSchema>;

export interface TenantTheme {
  id: string;
  tenantId: string;
  name: string;
  tokens: ThemeTokens;
  isActive: boolean;
  version: number;
}

export const classicTheme: ThemeTokens = {
  colors: {
    primary: "#b45309",
    primaryForeground: "#ffffff",
    secondary: "#78716c",
    background: "#fffbeb",
    foreground: "#1c1917",
    card: "#ffffff",
    cardForeground: "#1c1917",
    muted: "#f5f5f4",
    mutedForeground: "#57534e",
    accent: "#f59e0b",
    accentForeground: "#1c1917",
    border: "#e7e5e4",
    input: "#e7e5e4",
    ring: "#b45309",
    destructive: "#dc2626",
    destructiveForeground: "#ffffff",
  },
  radius: "0.625rem",
  fontSans: "system-ui, sans-serif",
  fontHeading: "system-ui, sans-serif",
};

/**
 * Phase 18 — default: light, minimal.
 *
 * Safed background, gehre slati (near-black) text, halke gray borders, ek hi accent.
 * Koi cream/amber tint nahi — screen par sirf kaam ki cheezein nazar aayein.
 */
export const minimalTheme: ThemeTokens = {
  colors: {
    primary: "#111827",
    primaryForeground: "#ffffff",
    secondary: "#f3f4f6",
    background: "#ffffff",
    foreground: "#111827",
    card: "#ffffff",
    cardForeground: "#111827",
    muted: "#f7f8f9",
    mutedForeground: "#6b7280",
    accent: "#f3f4f6",
    accentForeground: "#111827",
    border: "#e5e7eb",
    input: "#e5e7eb",
    ring: "#111827",
    destructive: "#dc2626",
    destructiveForeground: "#ffffff",
  },
  radius: "0.5rem",
  fontSans: "system-ui, sans-serif",
  fontHeading: "system-ui, sans-serif",
};

export const modernTheme: ThemeTokens = {
  colors: {
    primary: "#0ea5e9",
    primaryForeground: "#082f49",
    secondary: "#334155",
    background: "#0f172a",
    foreground: "#f1f5f9",
    card: "#1e293b",
    cardForeground: "#f1f5f9",
    muted: "#1e293b",
    mutedForeground: "#94a3b8",
    accent: "#38bdf8",
    accentForeground: "#082f49",
    border: "#334155",
    input: "#334155",
    ring: "#38bdf8",
    destructive: "#ef4444",
    destructiveForeground: "#ffffff",
  },
  radius: "0.375rem",
  fontSans: "system-ui, sans-serif",
  fontHeading: "system-ui, sans-serif",
};

export const SAMPLE_THEMES: Record<string, ThemeTokens> = {
  minimal: minimalTheme,
  classic: classicTheme,
  modern: modernTheme,
};

/** Default theme — pehla wala (minimal) hi default hai. */
export const DEFAULT_THEME = "minimal";

export function themeToCssVariables(tokens: ThemeTokens): Record<string, string> {
  const c = tokens.colors;
  return {
    "--primary": c.primary,
    "--primary-foreground": c.primaryForeground,
    "--secondary": c.secondary,
    "--background": c.background,
    "--foreground": c.foreground,
    "--card": c.card,
    "--card-foreground": c.cardForeground,
    "--muted": c.muted,
    "--muted-foreground": c.mutedForeground,
    "--accent": c.accent,
    "--accent-foreground": c.accentForeground,
    "--border": c.border,
    "--input": c.input,
    "--ring": c.ring,
    "--destructive": c.destructive,
    "--destructive-foreground": c.destructiveForeground,
    "--radius": tokens.radius,
    "--font-sans": tokens.fontSans,
    "--font-heading": tokens.fontHeading ?? tokens.fontSans,
  };
}

export function validateTokens(input: unknown): ThemeTokens {
  return themeTokensSchema.parse(input);
}

export * from "./presets";
export * from "./contrast";
