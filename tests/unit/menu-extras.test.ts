import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import {
  ALLERGENS,
  CHANNELS,
  ITEM_TAGS,
  MAX_PHOTOS_PER_ITEM,
  RATING_PUBLISH_THRESHOLD,
  allergenLabelKey,
  availableAt,
  channelLabelKey,
  defaultVariant,
  effectivePrice,
  maskPhone,
  nextMediaPosition,
  normalizeChannel,
  parseContactMessage,
  parseMedia,
  parseReview,
  parseVariant,
  primaryMedia,
  ratingParts,
  ratingSummary,
  refillAllows,
  refillPriceMinor,
  reviewStatusLabelKey,
  reviewStatusTone,
  tagLabelKey,
  validateMedia,
  validateRefill,
  validateVariant,
  validateWindow,
} from "../../apps/web/lib/menu/extras";

const ROOT = path.resolve(__dirname, "../..");
const SQL = fs.readFileSync(path.join(ROOT, "supabase/migrations/0034_menu_media_pricing.sql"), "utf8");

const media = {
  path: "menu/demo/chai-1.jpg",
  altEn: "Chai in a cup",
  altUr: "Cup mein chai",
  sizes: { "400": "chai-400.webp", "800": "chai-800.webp" },
};

describe("dish media — photo + alt", () => {
  it("alt dono zabanon mein lazmi", () => {
    expect(validateMedia(media)).toBeNull();
    expect(validateMedia({ ...media, altEn: " " })).toBe("alt_en");
    expect(validateMedia({ ...media, altUr: "" })).toBe("alt_ur");
  });

  it("path aur sizes ki jaanch", () => {
    expect(validateMedia({ ...media, path: "x" })).toBe("path");
    expect(validateMedia({ ...media, sizes: {} })).toBe("sizes");
    expect(validateMedia({ ...media, position: 12 })).toBe("positions");
  });

  it("5 photo se zyada nahi", () => {
    expect(validateMedia(media, MAX_PHOTOS_PER_ITEM - 1)).toBeNull();
    expect(validateMedia(media, MAX_PHOTOS_PER_ITEM)).toBe("too_many");
  });

  it("agli position aur primary photo", () => {
    expect(nextMediaPosition([])).toBe(0);
    expect(nextMediaPosition([0, 1, 3])).toBe(4);
    expect(nextMediaPosition([9])).toBe(9);

    const photos = [
      { id: "a", isPrimary: false, position: 2 },
      { id: "b", isPrimary: true, position: 1 },
    ];
    expect(primaryMedia(photos)?.id).toBe("b");
    expect(primaryMedia([{ id: "c", isPrimary: false, position: 5 }])?.id).toBe("c");
    expect(primaryMedia([])).toBeNull();
  });

  it("parse", () => {
    expect(
      parseMedia({
        id: "m1",
        item_id: "i1",
        path: "p.jpg",
        alt_en: "A",
        alt_ur: "B",
        sizes: { 400: "x.webp" },
        is_primary: true,
      }),
    ).toMatchObject({ itemId: "i1", altEn: "A", altUr: "B", isPrimary: true });
  });
});

describe("variants + channel price", () => {
  it("variant ki jaanch", () => {
    expect(validateVariant({ nameEn: "Full", priceMinor: 55000 })).toBeNull();
    expect(validateVariant({ nameEn: "", priceMinor: 100 })).toBe("name");
    expect(validateVariant({ nameEn: "Full", priceMinor: -1 })).toBe("price");
  });

  it("default variant pehle", () => {
    expect(defaultVariant([{ isDefault: false, priceMinor: 1 }, { isDefault: true, priceMinor: 2 }])?.priceMinor).toBe(2);
    expect(defaultVariant([{ isDefault: false, priceMinor: 7 }])?.priceMinor).toBe(7);
    expect(defaultVariant([])).toBeNull();
  });

  it("price ka fallback: channel → variant → base", () => {
    expect(effectivePrice({ basePriceMinor: 45000, channelPriceMinor: 60000, variantPriceMinor: 55000 })).toBe(60000);
    expect(effectivePrice({ basePriceMinor: 45000, channelPriceMinor: null, variantPriceMinor: 55000 })).toBe(55000);
    expect(effectivePrice({ basePriceMinor: 45000 })).toBe(45000);
  });

  it("channel normalize + labels", () => {
    expect(CHANNELS).toHaveLength(4);
    expect(normalizeChannel("online")).toBe("online");
    expect(normalizeChannel("telepathy")).toBe("dine_in");
    expect(channelLabelKey("takeaway")).toBe("Takeaway");
    expect(channelLabelKey("nope")).toBe("Dine-in");
  });
});

describe("refill policy", () => {
  it("policy ki jaanch", () => {
    expect(validateRefill({ policy: "none" })).toBeNull();
    expect(validateRefill({ policy: "free_unlimited" })).toBeNull();
    expect(validateRefill({ policy: "free_limited", limit: 2 })).toBeNull();
    expect(validateRefill({ policy: "free_limited" })).toBe("limit");
    expect(validateRefill({ policy: "free_limited", limit: 99 })).toBe("limit");
    expect(validateRefill({ policy: "discounted", discountPercent: 50 })).toBeNull();
    expect(validateRefill({ policy: "discounted" })).toBe("discount");
    expect(validateRefill({ policy: "unlimited" })).toBe("policy");
  });

  it("refill allowed aur price", () => {
    expect(refillAllows("none", 0)).toBe(false);
    expect(refillAllows("free_unlimited", 9)).toBe(true);
    expect(refillAllows("free_limited", 0)).toBe(true);
    expect(refillAllows("free_limited", 1)).toBe(false);

    expect(refillPriceMinor({ policy: "free_unlimited", unitPriceMinor: 45000 })).toBe(0);
    expect(refillPriceMinor({ policy: "free_limited", unitPriceMinor: 45000 })).toBe(0);
    expect(refillPriceMinor({ policy: "discounted", unitPriceMinor: 45000, discountPercent: 50 })).toBe(22500);
    expect(refillPriceMinor({ policy: "none", unitPriceMinor: 45000 })).toBe(45000);
  });
});

describe("availability windows", () => {
  it("window ki jaanch", () => {
    expect(validateWindow({ dayOfWeek: null, startTime: "08:00", endTime: "11:00" })).toBeNull();
    expect(validateWindow({ dayOfWeek: 7, startTime: "08:00", endTime: "11:00" })).toBe("day");
    expect(validateWindow({ dayOfWeek: 1, startTime: "18:00", endTime: "09:00" })).toBe("times");
  });

  it("abhi available hai ya nahi", () => {
    const base = {
      isActive: true,
      isAvailable: true,
      soldOutUntil: null,
      windows: [{ dayOfWeek: null, startTime: "08:00", endTime: "11:00" }],
      at: "2026-12-01T09:30:00",
    };

    expect(availableAt(base)).toBe(true);
    expect(availableAt({ ...base, at: "2026-12-01T15:00:00" })).toBe(false);
    expect(availableAt({ ...base, windows: [] })).toBe(true);
    expect(availableAt({ ...base, isAvailable: false })).toBe(false);
    expect(availableAt({ ...base, soldOutUntil: "2026-12-05T00:00:00" })).toBe(false);
    expect(
      availableAt({ ...base, windows: [{ dayOfWeek: (new Date(base.at).getDay() + 1) % 7, startTime: "08:00", endTime: "11:00" }] }),
    ).toBe(false);
    expect(availableAt({ ...base, windows: [{ dayOfWeek: new Date(base.at).getDay(), startTime: "08:00", endTime: "11:00" }] })).toBe(true);
  });
});

describe("tags, allergens, reviews, contact", () => {
  it("labels", () => {
    expect(ITEM_TAGS).toHaveLength(8);
    expect(ALLERGENS).toHaveLength(10);
    expect(tagLabelKey("chef_pick")).toBe("Chef's pick");
    expect(allergenLabelKey("nuts")).toBe("Nuts");
    expect(reviewStatusLabelKey("approved")).toBe("Published");
    expect(reviewStatusTone("pending")).toBe("warning");
    expect(reviewStatusTone("hidden")).toBe("muted");
  });

  it("rating summary + stars", () => {
    expect(ratingSummary([])).toEqual({ count: 0, average: 0, published: false });
    expect(ratingSummary([5, 4])).toEqual({ count: 2, average: 4.5, published: false });
    expect(ratingSummary([5, 5, 4, 4, 3])).toEqual({ count: 5, average: 4.2, published: true });
    expect(RATING_PUBLISH_THRESHOLD).toBe(5);
    expect(ratingParts(4.5)).toEqual({ full: 4, half: true, empty: 0 });
    expect(ratingParts(0)).toEqual({ full: 0, half: false, empty: 5 });
    expect(ratingParts(3.2)).toEqual({ full: 3, half: false, empty: 2 });
  });

  it("parse review + contact", () => {
    expect(parseReview({ id: "r1", item_id: "i1", rating: 5, status: "approved", reply: "Shukriya" })).toMatchObject({
      rating: 5,
      status: "approved",
      reply: "Shukriya",
    });
    expect(parseVariant({ id: "v1", item_id: "i1", name_en: "Full", price_minor: 55000, is_default: true })).toMatchObject({
      nameEn: "Full",
      priceMinor: 55000,
      isDefault: true,
    });
    expect(
      parseContactMessage({ id: "c1", name: "Sana", phone: "03001234567", message: "hi there", status: "new" }),
    ).toMatchObject({ name: "Sana", status: "new" });
    expect(maskPhone("0300-1234567")).toBe("030•••••67");
    expect(maskPhone("12")).toBe("•••");
  });
});

describe("migration 0034 wiring", () => {
  it("tables aur RPCs", () => {
    expect(SQL).toContain("create table if not exists public.menu_item_media");
    expect(SQL).toContain("create table if not exists public.menu_item_variants");
    expect(SQL).toContain("create table if not exists public.menu_item_channels");
    expect(SQL).toContain("create table if not exists public.menu_item_tags");
    expect(SQL).toContain("create table if not exists public.menu_item_allergens");
    expect(SQL).toContain("create table if not exists public.menu_item_availability");
    expect(SQL).toContain("create table if not exists public.item_reviews");
    expect(SQL).toContain("create table if not exists public.contact_messages");
    expect(SQL).toContain("function public.menu_item_meta_save");
    expect(SQL).toContain("function public.menu_item_media_save");
    expect(SQL).toContain("function public.menu_item_effective_price");
    expect(SQL).toContain("function public.item_review_create");
    expect(SQL).toContain("function public.contact_message_create");
  });

  it("alt dono zabanon mein lazmi hai (SQL)", () => {
    expect(SQL).toContain("alt_en text not null");
    expect(SQL).toContain("alt_ur text not null");
    expect(SQL).toContain("alt text is required in both languages");
  });

  it("reviews verified order ke baghair nahi", () => {
    expect(SQL).toContain("a verified order is required for a review");
    expect(SQL).toContain("status in ('served', 'completed')");
  });

  it("delete band", () => {
    expect(SQL).toContain("on delete to public.item_reviews do instead nothing");
    expect(SQL).toContain("on delete to public.contact_messages do instead nothing");
  });
});
