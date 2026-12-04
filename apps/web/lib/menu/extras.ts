/**
 * Phase 46.1 — dish extras: photos, variants, channel prices, tags,
 * allergens, availability, refill policy, reviews aur contact inbox ke
 * pure helpers. Server par DB RPC wahi rules lagate hain (0034).
 */

export const CHANNELS = ["dine_in", "takeaway", "online", "aggregator"] as const;
export type Channel = (typeof CHANNELS)[number];

export const ITEM_TAGS = [
  "veg",
  "vegan",
  "spicy",
  "new",
  "chef_pick",
  "popular",
  "gluten_free",
  "jain",
] as const;
export type ItemTag = (typeof ITEM_TAGS)[number];

export const ALLERGENS = [
  "gluten",
  "dairy",
  "nuts",
  "peanuts",
  "egg",
  "soy",
  "shellfish",
  "fish",
  "sesame",
  "mustard",
] as const;
export type Allergen = (typeof ALLERGENS)[number];

export const REFILL_POLICIES = ["none", "free_unlimited", "free_limited", "discounted"] as const;
export type RefillPolicy = (typeof REFILL_POLICIES)[number];

export const REVIEW_STATUSES = ["pending", "approved", "hidden"] as const;
export type ReviewStatus = (typeof REVIEW_STATUSES)[number];

export const MAX_PHOTOS_PER_ITEM = 5;
export const RATING_PUBLISH_THRESHOLD = 5;

export type MediaInput = {
  path: string;
  altEn: string;
  altUr: string;
  sizes: Record<string, string>;
  position?: number;
  isPrimary?: boolean;
};

export type MediaError = "path" | "alt_en" | "alt_ur" | "sizes" | "positions" | "too_many" | null;

export function validateMedia(input: MediaInput, activeCount = 0): MediaError {
  if (input.path.trim().length < 3) return "path";
  if (input.altEn.trim().length < 1 || input.altEn.trim().length > 160) return "alt_en";
  if (input.altUr.trim().length < 1 || input.altUr.trim().length > 160) return "alt_ur";
  if (!input.sizes || Object.keys(input.sizes).length === 0) return "sizes";
  if (input.position !== undefined && (input.position < 0 || input.position > 9)) return "positions";
  if (activeCount >= MAX_PHOTOS_PER_ITEM) return "too_many";
  return null;
}

export function nextMediaPosition(positions: readonly number[]): number {
  if (positions.length === 0) return 0;
  return Math.min(9, Math.max(...positions) + 1);
}

export function primaryMedia<T extends { isPrimary: boolean; position: number }>(media: readonly T[]): T | null {
  const flagged = media.find((photo) => photo.isPrimary);
  if (flagged) return flagged;
  if (media.length === 0) return null;
  return [...media].sort((a, b) => a.position - b.position)[0] ?? null;
}

export type VariantInput = { nameEn: string; priceMinor: number };
export type VariantError = "name" | "price" | null;

export function validateVariant(input: VariantInput): VariantError {
  const name = input.nameEn.trim();
  if (name.length < 1 || name.length > 40) return "name";
  if (!Number.isFinite(input.priceMinor) || input.priceMinor < 0) return "price";
  return null;
}

export function defaultVariant<T extends { isDefault: boolean; priceMinor: number }>(
  variants: readonly T[],
): T | null {
  return variants.find((variant) => variant.isDefault) ?? variants[0] ?? null;
}

export function effectivePrice(input: {
  basePriceMinor: number;
  channelPriceMinor?: number | null;
  variantPriceMinor?: number | null;
}): number {
  if (typeof input.channelPriceMinor === "number") return input.channelPriceMinor;
  if (typeof input.variantPriceMinor === "number") return input.variantPriceMinor;
  return input.basePriceMinor;
}

export function normalizeChannel(channel: string): Channel {
  return (CHANNELS as readonly string[]).includes(channel) ? (channel as Channel) : "dine_in";
}

export type RefillInput = { policy: string; limit?: number | null; discountPercent?: number | null };
export type RefillError = "policy" | "limit" | "discount" | null;

export function validateRefill(input: RefillInput): RefillError {
  if (!(REFILL_POLICIES as readonly string[]).includes(input.policy)) return "policy";
  if (input.policy === "free_limited") {
    if (!Number.isInteger(input.limit) || (input.limit ?? 0) < 1 || (input.limit ?? 0) > 20) return "limit";
  }
  if (input.policy === "discounted") {
    const percent = input.discountPercent ?? 0;
    if (!Number.isInteger(percent) || percent < 1 || percent > 100) return "discount";
  }
  return null;
}

export function refillAllows(policy: string, alreadyRefilled: number): boolean {
  if (policy === "none") return false;
  if (policy === "free_unlimited") return true;
  return alreadyRefilled < 1;
}

export function refillPriceMinor(input: {
  policy: string;
  unitPriceMinor: number;
  discountPercent?: number | null;
}): number {
  if (input.policy === "free_unlimited" || input.policy === "free_limited") return 0;
  if (input.policy === "discounted") {
    const percent = input.discountPercent ?? 0;
    return Math.round((input.unitPriceMinor * (100 - percent)) / 100);
  }
  return input.unitPriceMinor;
}

export type AvailabilityWindow = { dayOfWeek: number | null; startTime: string; endTime: string };

export type WindowError = "day" | "times" | null;

export function validateWindow(input: AvailabilityWindow): WindowError {
  if (input.dayOfWeek !== null && (input.dayOfWeek < 0 || input.dayOfWeek > 6)) return "day";
  if (!input.startTime || !input.endTime || input.startTime >= input.endTime) return "times";
  return null;
}

function minutesOf(time: string): number {
  const [hours, minutes] = time.slice(0, 5).split(":").map((part) => Number(part));
  return (hours || 0) * 60 + (minutes || 0);
}

export function availableAt(input: {
  isActive: boolean;
  isAvailable: boolean;
  soldOutUntil?: string | null;
  windows: readonly AvailabilityWindow[];
  at: string;
}): boolean {
  if (!input.isActive || !input.isAvailable) return false;
  if (input.soldOutUntil && new Date(input.soldOutUntil).getTime() > new Date(input.at).getTime()) return false;
  if (input.windows.length === 0) return true;

  const atDate = new Date(input.at);
  const day = atDate.getDay();
  const minutes = atDate.getHours() * 60 + atDate.getMinutes();

  return input.windows.some(
    (window) =>
      (window.dayOfWeek === null || window.dayOfWeek === day) &&
      minutes >= minutesOf(window.startTime) &&
      minutes < minutesOf(window.endTime),
  );
}

export function tagLabelKey(tag: string): string {
  const labels: Record<string, string> = {
    veg: "Veg",
    vegan: "Vegan",
    spicy: "Spicy",
    new: "New",
    chef_pick: "Chef's pick",
    popular: "Popular",
    gluten_free: "Gluten free",
    jain: "Jain",
  };

  return labels[tag] ?? "Tag";
}

export function allergenLabelKey(allergen: string): string {
  const labels: Record<string, string> = {
    gluten: "Gluten",
    dairy: "Dairy",
    nuts: "Nuts",
    peanuts: "Peanuts",
    egg: "Egg",
    soy: "Soy",
    shellfish: "Shellfish",
    fish: "Fish",
    sesame: "Sesame",
    mustard: "Mustard",
  };

  return labels[allergen] ?? "Allergen";
}

export function channelLabelKey(channel: string): string {
  const labels: Record<string, string> = {
    dine_in: "Dine-in",
    takeaway: "Takeaway",
    online: "Online",
    aggregator: "Aggregator",
  };

  return labels[normalizeChannel(channel)] ?? "Dine-in";
}

export function reviewStatusLabelKey(status: string): string {
  if (status === "approved") return "Published";
  if (status === "hidden") return "Hidden";
  return "Waiting for approval";
}

export function reviewStatusTone(status: string): "success" | "warning" | "muted" {
  if (status === "approved") return "success";
  if (status === "hidden") return "muted";
  return "warning";
}

export type RatingSummary = { count: number; average: number; published: boolean };

export function ratingSummary(ratings: readonly number[]): RatingSummary {
  const count = ratings.length;
  if (count === 0) return { count: 0, average: 0, published: false };

  const total = ratings.reduce((sum, rating) => sum + rating, 0);
  const average = Math.round((total / count) * 100) / 100;

  return { count, average, published: count >= RATING_PUBLISH_THRESHOLD };
}

export function ratingParts(average: number): { full: number; half: boolean; empty: number } {
  const rounded = Math.round(Math.max(0, Math.min(5, average)) * 2) / 2;
  const full = Math.floor(rounded);
  const half = rounded - full >= 0.5;

  return { full, half, empty: Math.max(0, 5 - full - (half ? 1 : 0)) };
}

export function parseMedia(raw: Record<string, unknown>) {
  return {
    id: String(raw.id ?? ""),
    itemId: String(raw.item_id ?? ""),
    path: String(raw.path ?? ""),
    sizes: (raw.sizes as Record<string, string>) ?? {},
    blurHash: raw.blur_hash ? String(raw.blur_hash) : null,
    altEn: String(raw.alt_en ?? ""),
    altUr: String(raw.alt_ur ?? ""),
    position: Number(raw.position ?? 0),
    isPrimary: raw.is_primary === true,
  };
}

export function parseVariant(raw: Record<string, unknown>) {
  return {
    id: String(raw.id ?? ""),
    itemId: String(raw.item_id ?? ""),
    nameEn: String(raw.name_en ?? ""),
    nameUr: raw.name_ur ? String(raw.name_ur) : null,
    priceMinor: Number(raw.price_minor ?? 0),
    isDefault: raw.is_default === true,
    sortOrder: Number(raw.sort_order ?? 0),
  };
}

export function parseReview(raw: Record<string, unknown>) {
  return {
    id: String(raw.id ?? ""),
    itemId: String(raw.item_id ?? ""),
    rating: Number(raw.rating ?? 0),
    body: raw.body ? String(raw.body) : null,
    customerName: raw.customer_name ? String(raw.customer_name) : null,
    status: String(raw.status ?? "pending"),
    reply: raw.reply ? String(raw.reply) : null,
    createdAt: String(raw.created_at ?? ""),
  };
}

export function parseContactMessage(raw: Record<string, unknown>) {
  return {
    id: String(raw.id ?? ""),
    name: String(raw.name ?? ""),
    phone: String(raw.phone ?? ""),
    message: String(raw.message ?? ""),
    status: String(raw.status ?? "new"),
    forwardedTo: raw.forwarded_to ? String(raw.forwarded_to) : null,
    createdAt: String(raw.created_at ?? ""),
  };
}

export function maskPhone(phone: string): string {
  const digits = phone.replace(/[^0-9]/g, "");
  if (digits.length < 5) return "•••";
  return `${digits.slice(0, 3)}•••••${digits.slice(-2)}`;
}
