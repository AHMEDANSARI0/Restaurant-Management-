import type { ThemeTokens } from "./index";

export type WcagLevel = "AAA" | "AA" | "AA-large" | "fail";

export type ContrastPair = {
  foreground: keyof ThemeTokens["colors"];
  background: keyof ThemeTokens["colors"];
  minimum: number;
};

export type ContrastFinding = {
  foreground: string;
  background: string;
  ratio: number;
  level: WcagLevel;
  minimum: number;
  passes: boolean;
};

const HEX = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;

export function parseHex(color: string): [number, number, number] | null {
  const value = color.trim();
  if (!HEX.test(value)) return null;
  const hex = value.slice(1);
  const full =
    hex.length === 3
      ? hex
          .split("")
          .map((part) => part + part)
          .join("")
      : hex;

  return [
    parseInt(full.slice(0, 2), 16),
    parseInt(full.slice(2, 4), 16),
    parseInt(full.slice(4, 6), 16),
  ];
}

function channelLuminance(channel: number): number {
  const value = channel / 255;
  return value <= 0.03928 ? value / 12.92 : Math.pow((value + 0.055) / 1.055, 2.4);
}

export function relativeLuminance(color: string): number {
  const rgb = parseHex(color);
  if (!rgb) return 0;
  const [r, g, b] = rgb;
  return 0.2126 * channelLuminance(r) + 0.7152 * channelLuminance(g) + 0.0722 * channelLuminance(b);
}

export function contrastRatio(foreground: string, background: string): number {
  const a = relativeLuminance(foreground);
  const b = relativeLuminance(background);
  const lighter = Math.max(a, b);
  const darker = Math.min(a, b);
  return Math.round(((lighter + 0.05) / (darker + 0.05)) * 100) / 100;
}

export function wcagLevel(ratio: number): WcagLevel {
  if (ratio >= 7) return "AAA";
  if (ratio >= 4.5) return "AA";
  if (ratio >= 3) return "AA-large";
  return "fail";
}

export const CONTRAST_PAIRS: ContrastPair[] = [
  { foreground: "foreground", background: "background", minimum: 4.5 },
  { foreground: "primaryForeground", background: "primary", minimum: 4.5 },
  { foreground: "cardForeground", background: "card", minimum: 4.5 },
  { foreground: "mutedForeground", background: "muted", minimum: 4.5 },
  { foreground: "accentForeground", background: "accent", minimum: 4.5 },
  { foreground: "destructiveForeground", background: "destructive", minimum: 4.5 },
  { foreground: "foreground", background: "card", minimum: 4.5 },
  { foreground: "background", background: "primary", minimum: 3 },
];

export function auditTheme(tokens: ThemeTokens): ContrastFinding[] {
  return CONTRAST_PAIRS.map((pair) => {
    const ratio = contrastRatio(tokens.colors[pair.foreground], tokens.colors[pair.background]);

    return {
      foreground: pair.foreground,
      background: pair.background,
      ratio,
      level: wcagLevel(ratio),
      minimum: pair.minimum,
      passes: ratio >= pair.minimum,
    };
  });
}

export function themePassesAA(tokens: ThemeTokens): boolean {
  return auditTheme(tokens).every((finding) => finding.passes);
}
