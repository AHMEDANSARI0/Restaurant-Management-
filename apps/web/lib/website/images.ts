/**
 * Phase 46.2 — website images.
 *
 * Blur placeholder: tokens se gradient banta hai, koi extra request nahi.
 */

export const IMAGE_WIDTHS = [400, 800, 1600] as const;
export type ImageWidth = (typeof IMAGE_WIDTHS)[number];

export type ImagePreset = "hero" | "card" | "thumb" | "gallery";

export const IMAGE_PRESETS: Record<ImagePreset, { sizes: string; width: number; height: number }> = {
  hero: { sizes: "100vw", width: 1600, height: 900 },
  card: { sizes: "(max-width: 640px) 100vw, 50vw", width: 800, height: 800 },
  thumb: { sizes: "(max-width: 640px) 50vw, 25vw", width: 400, height: 400 },
  gallery: { sizes: "(max-width: 640px) 50vw, 33vw", width: 800, height: 800 },
};

function hashToHue(seed: string): number {
  let hash = 0;
  for (let index = 0; index < seed.length; index += 1) {
    hash = (hash * 31 + seed.charCodeAt(index)) % 360;
  }
  return hash;
}

export function blurStyle(seed: string): { backgroundImage: string } {
  const hue = hashToHue(seed || "dish");
  return {
    backgroundImage: `linear-gradient(135deg, hsl(${hue} 24% 82%), hsl(${(hue + 40) % 360} 20% 66%))`,
  };
}

export function blurSeedFor(src: string): string {
  return src.split("/").pop()?.split("?")[0] ?? src;
}

export function pickSource(sizes: Record<string, string>, width: number): string | null {
  const available = IMAGE_WIDTHS.filter((candidate) => sizes[String(candidate)]);
  if (available.length === 0) return null;
  const chosen = available.find((candidate) => candidate >= width) ?? available[available.length - 1];
  return sizes[String(chosen)] ?? null;
}

/** 48.2 — dish photo ka public URL (logic `lib/menu/photo-url.ts` mein hai, aik hi jagah). */
export { menuPhotoUrl } from "@/lib/menu/photo-url";

export function requireAlt(alt: string | null | undefined): string {
  const value = (alt ?? "").trim();
  return value.length > 0 ? value : "";
}

export function isDecorative(alt: string | null | undefined): boolean {
  return (alt ?? "").trim().length === 0;
}
