import { createAdminClient } from "@/lib/supabase/admin";
import { menuPhotoUrl } from "./photo-url";

/** 48.2 — dish ki tafseel: photo, half/full, channel price, tags, allergens. */

export type DishPhoto = {
  id: string;
  path: string;
  sizes: Record<string, string>;
  blurHash: string | null;
  altEn: string;
  altUr: string;
  position: number;
  isPrimary: boolean;
};

export type DishVariant = {
  id: string;
  nameEn: string;
  nameUr: string | null;
  priceMinor: number;
  isDefault: boolean;
  sortOrder: number;
};

export type ChannelKey = "dine_in" | "takeaway" | "online" | "aggregator";

export type DishDetail = {
  item: {
    id: string;
    name: string;
    nameUr: string | null;
    sku: string | null;
    categoryId: string | null;
    basePriceMinor: number;
    isAvailable: boolean;
    isActive: boolean;
    recipeNote: string | null;
  };
  photos: DishPhoto[];
  variants: DishVariant[];
  channels: Partial<Record<ChannelKey, { priceMinor: number; isActive: boolean }>>;
  effectivePrices: Record<"dine_in" | "takeaway" | "online", number>;
  tags: string[];
  allergens: string[];
};

export const DISH_TAGS = [
  "veg",
  "vegan",
  "spicy",
  "new",
  "chef_pick",
  "popular",
  "gluten_free",
  "jain",
] as const;

export const DISH_ALLERGENS = [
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

/** Channel price sirf in teen par set hoti hai; aggregator (Foodpanda) DB mein hai magar UI se nahi. */
export const PRICE_CHANNELS: { key: ChannelKey; label: string; hint: string }[] = [
  { key: "dine_in", label: "Dine-in", hint: "Table par khaana" },
  { key: "takeaway", label: "Takeaway", hint: "Parcel / pickup" },
  { key: "online", label: "Online / delivery", hint: "Website aur rider" },
];

export const MAX_PHOTOS = 5;

type RawDetail = {
  item: {
    id: string;
    name: string;
    name_ur: string | null;
    sku: string | null;
    category_id: string | null;
    base_price_minor: number;
    is_available: boolean;
    is_active: boolean;
    recipe_note: string | null;
  };
  photos: {
    id: string;
    path: string;
    sizes: Record<string, string> | null;
    blur_hash: string | null;
    alt_en: string;
    alt_ur: string;
    position: number;
    is_primary: boolean;
  }[];
  variants: {
    id: string;
    name_en: string;
    name_ur: string | null;
    price_minor: number;
    is_default: boolean;
    sort_order: number;
  }[];
  channels: Record<string, { price_minor: number; is_active: boolean }>;
  effective_prices: Record<string, number>;
  tags: string[];
  allergens: string[];
};

export function mapDishDetail(raw: RawDetail): DishDetail {
  const channels: DishDetail["channels"] = {};
  for (const [key, value] of Object.entries(raw.channels ?? {})) {
    channels[key as ChannelKey] = { priceMinor: Number(value.price_minor), isActive: Boolean(value.is_active) };
  }

  return {
    item: {
      id: raw.item.id,
      name: raw.item.name,
      nameUr: raw.item.name_ur,
      sku: raw.item.sku,
      categoryId: raw.item.category_id,
      basePriceMinor: Number(raw.item.base_price_minor),
      isAvailable: raw.item.is_available,
      isActive: raw.item.is_active,
      recipeNote: raw.item.recipe_note,
    },
    photos: (raw.photos ?? []).map((photo) => ({
      id: photo.id,
      path: photo.path,
      sizes: photo.sizes ?? {},
      blurHash: photo.blur_hash,
      altEn: photo.alt_en,
      altUr: photo.alt_ur,
      position: photo.position,
      isPrimary: photo.is_primary,
    })),
    variants: (raw.variants ?? []).map((variant) => ({
      id: variant.id,
      nameEn: variant.name_en,
      nameUr: variant.name_ur,
      priceMinor: Number(variant.price_minor),
      isDefault: variant.is_default,
      sortOrder: variant.sort_order,
    })),
    channels,
    effectivePrices: {
      dine_in: Number(raw.effective_prices?.dine_in ?? raw.item.base_price_minor),
      takeaway: Number(raw.effective_prices?.takeaway ?? raw.item.base_price_minor),
      online: Number(raw.effective_prices?.online ?? raw.item.base_price_minor),
    },
    tags: raw.tags ?? [],
    allergens: raw.allergens ?? [],
  };
}

export async function loadDishDetail(tenantId: string, itemId: string): Promise<DishDetail | null> {
  const supabase = createAdminClient();
  const { data, error } = await supabase.rpc("menu_item_detail", {
    p: { tenant_id: tenantId, item_id: itemId },
  });
  if (error || !data) return null;
  return mapDishDetail(data as RawDetail);
}

/** Photo ka public URL (bucket `menu-media` public hai). */
export function photoUrl(path: string): string {
  return menuPhotoUrl(path);
}

export type DetailGap = "photo" | "alt_ur" | "variant" | "online_price" | "tags" | "allergens";

/** Kya kya bacha hai — owner ko seedha dikhane ke liye (dish 100% tayyar hai ya nahi). */
export function detailGaps(detail: DishDetail): DetailGap[] {
  const gaps: DetailGap[] = [];
  if (detail.photos.length === 0) gaps.push("photo");
  if (detail.photos.some((photo) => !photo.altUr.trim())) gaps.push("alt_ur");
  if (detail.variants.length === 0) gaps.push("variant");
  if (!detail.channels.online) gaps.push("online_price");
  if (detail.tags.length === 0) gaps.push("tags");
  if (detail.allergens.length === 0) gaps.push("allergens");
  return gaps;
}

export function detailScore(detail: DishDetail): number {
  const total = 6;
  return Math.round(((total - detailGaps(detail).length) / total) * 100);
}

/** "1,450" → 145000; ghalat input → null. */
export function parseRupeesToMinor(raw: string): number | null {
  const cleaned = raw.replace(/[,\s]/g, "");
  if (!cleaned || !/^\d+(\.\d{0,2})?$/.test(cleaned)) return null;
  const value = Number(cleaned);
  if (!Number.isFinite(value)) return null;
  return Math.round(value * 100);
}
