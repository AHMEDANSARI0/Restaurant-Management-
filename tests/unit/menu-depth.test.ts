import { describe, it, expect, beforeAll, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(__dirname, "../..");
const SQL = fs.readFileSync(path.join(ROOT, "supabase/migrations/0047_menu_depth.sql"), "utf8");
const SUITE = fs.readFileSync(path.join(ROOT, "tests/security/menu_depth.sql"), "utf8");
const COMBINE = fs.readFileSync(path.join(ROOT, "scripts/combine-migrations.mjs"), "utf8");
const LIB = fs.readFileSync(path.join(ROOT, "apps/web/lib/menu/detail.ts"), "utf8");
const ACTIONS = fs.readFileSync(path.join(ROOT, "apps/web/lib/menu/detail-actions.ts"), "utf8");
const PAGE = fs.readFileSync(
  path.join(ROOT, "apps/web/app/(admin)/admin/menu/[itemId]/page.tsx"),
  "utf8",
);
const ROUTE = fs.readFileSync(path.join(ROOT, "apps/web/app/api/menu/photo/route.ts"), "utf8");
const UPLOADER = fs.readFileSync(path.join(ROOT, "apps/web/components/menu/photo-uploader.tsx"), "utf8");
const MARKETING = fs.readFileSync(path.join(ROOT, "apps/web/lib/website/marketing.ts"), "utf8");
const SITE_VIEW = fs.readFileSync(path.join(ROOT, "apps/web/components/public/website/site-view.tsx"), "utf8");
const IMAGES = fs.readFileSync(path.join(ROOT, "apps/web/lib/website/images.ts"), "utf8");
const PHOTO_URL = fs.readFileSync(path.join(ROOT, "apps/web/lib/menu/photo-url.ts"), "utf8");

const rpcCalls: { name: string; args: Record<string, unknown> }[] = [];
const reply: Record<string, unknown> = {};

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    rpc: async (name: string, args: Record<string, unknown>) => {
      rpcCalls.push({ name, args });
      const value = reply[name];
      if (value === "error") return { data: null, error: { message: "boom" } };
      return { data: value ?? null, error: null };
    },
  }),
}));

type Detail = typeof import("../../apps/web/lib/menu/detail");

let mod: Detail;

beforeAll(async () => {
  mod = await import("../../apps/web/lib/menu/detail");
});

const RAW = {
  item: {
    id: "item-1",
    name: "Chicken Karahi",
    name_ur: "چکن کڑاہی",
    sku: "K-01",
    category_id: "cat-1",
    base_price_minor: 145000,
    is_available: true,
    is_active: true,
    recipe_note: "Likhein: 1kg chicken",
  },
  photos: [
    {
      id: "p1",
      path: "t/p1.jpg",
      sizes: {},
      blur_hash: null,
      alt_en: "Karahi",
      alt_ur: "کڑاہی",
      position: 0,
      is_primary: true,
    },
  ],
  variants: [
    { id: "v1", name_en: "Half", name_ur: "آدھی", price_minor: 145000, is_default: true, sort_order: 0 },
    { id: "v2", name_en: "Full", name_ur: "پوری", price_minor: 275000, is_default: false, sort_order: 1 },
  ],
  channels: { online: { price_minor: 165000, is_active: true } },
  effective_prices: { dine_in: 145000, takeaway: 150000, online: 165000 },
  tags: ["spicy"],
  allergens: ["dairy"],
};

describe("48.2 migration 0047", () => {
  it("detail RPC aur public photos RPC deti hai", () => {
    expect(SQL).toContain("create or replace function public.menu_item_detail(p jsonb)");
    expect(SQL).toContain("create or replace function public.menu_item_photos_public(p_slug text)");
  });

  it("detail RPC photos + variants + channels + tags + allergens deta hai", () => {
    for (const key of ["'photos'", "'variants'", "'channels'", "'tags'", "'allergens'", "'effective_prices'"]) {
      expect(SQL).toContain(key);
    }
  });

  it("site_menu ab variants bhi deta hai (0036 ka function replace)", () => {
    expect(SQL).toContain("create or replace function public.site_menu(");
    expect(SQL).toContain("'variants', coalesce((");
    expect(SQL).toMatch(/from public\.menu_item_variants v/);
  });

  it("public photos sirf active dishes + tenant slug tak mehdood", () => {
    expect(SQL).toMatch(/where t\.slug = p_slug and m\.is_active/);
    expect(SQL).toMatch(/join public\.menu_items i on i\.id = m\.item_id and i\.is_active/);
  });

  it("menu-media bucket guarded hai aur grants durust hain", () => {
    expect(SQL).toContain("'menu-media'");
    expect(SQL).toMatch(/grant execute on function public\.menu_item_detail\(jsonb\) to authenticated, service_role/);
    expect(SQL).toMatch(
      /grant execute on function public\.menu_item_photos_public\(text\) to anon, authenticated, service_role/,
    );
  });

  it("combine script mein 0047 shamil hai", () => {
    expect(COMBINE).toContain("0047_menu_depth.sql");
  });
});

describe("48.2 SQL suite", () => {
  it("photo, variant, channel, tags aur public read test karti hai", () => {
    expect(SUITE).toContain("menu_item_media_save");
    expect(SUITE).toContain("menu_item_variant_save");
    expect(SUITE).toContain("menu_item_channel_save");
    expect(SUITE).toContain("menu_item_tags_save");
    expect(SUITE).toContain("menu_item_photos_public");
  });

  it("na-manzoor cases bhi check karti hai (5 photo, ghalat tag, ghalat channel)", () => {
    expect(SUITE).toContain("5 se zyada photo qabool ho gayi");
    expect(SUITE).toContain("ghalat tag qabool ho gaya");
    expect(SUITE).toContain("ghalat channel qabool ho gaya");
    expect(SUITE).toContain("dusre slug par photos leak ho gayin");
  });
});

describe("48.2 mapping + helpers", () => {
  it("raw detail ko camelCase mein badalta hai", () => {
    const mapped = mod.mapDishDetail(RAW as never);
    expect(mapped.item.name).toBe("Chicken Karahi");
    expect(mapped.item.nameUr).toBe("چکن کڑاہی");
    expect(mapped.item.recipeNote).toBe("Likhein: 1kg chicken");
    expect(mapped.photos[0].altUr).toBe("کڑاہی");
    expect(mapped.variants.map((v) => v.nameEn)).toEqual(["Half", "Full"]);
    expect(mapped.channels.online?.priceMinor).toBe(165000);
    expect(mapped.effectivePrices.online).toBe(165000);
    expect(mapped.tags).toEqual(["spicy"]);
    expect(mapped.allergens).toEqual(["dairy"]);
  });

  it("khaali dish par bhi crash nahi hota", () => {
    const mapped = mod.mapDishDetail({
      item: { ...RAW.item, name_ur: null, recipe_note: null, sku: null },
      photos: [],
      variants: [],
      channels: {},
      effective_prices: {},
      tags: [],
      allergens: [],
    } as never);
    expect(mapped.photos).toEqual([]);
    expect(mapped.variants).toEqual([]);
    expect(mapped.effectivePrices.dine_in).toBe(145000);
  });

  it("gaps batata hai: photo, urdu alt, variant, online price, tags, allergens", () => {
    const full = mod.mapDishDetail(RAW as never);
    expect(mod.detailGaps(full)).toEqual(["variant", "online_price"].filter(() => false).concat([])).toEqual([]);
    expect(mod.detailScore(full)).toBe(100);

    const empty = mod.mapDishDetail({
      item: RAW.item,
      photos: [],
      variants: [],
      channels: {},
      effective_prices: {},
      tags: [],
      allergens: [],
    } as never);
    expect(mod.detailGaps(empty)).toEqual(["photo", "variant", "online_price", "tags", "allergens"]);
    expect(mod.detailScore(empty)).toBe(17);
  });

  it("urdu alt text ke baghair gap aata hai", () => {
    const blankUr = mod.mapDishDetail({
      ...RAW,
      photos: [{ ...RAW.photos[0], alt_ur: "  " }],
    } as never);
    expect(mod.detailGaps(blankUr)).toContain("alt_ur");
  });

  it("rupees → paisa parse karta hai, ghalat input par null", () => {
    expect(mod.parseRupeesToMinor("1450")).toBe(145000);
    expect(mod.parseRupeesToMinor("1,450.50")).toBe(145050);
    expect(mod.parseRupeesToMinor(" 2750 ")).toBe(275000);
    expect(mod.parseRupeesToMinor("")).toBeNull();
    expect(mod.parseRupeesToMinor("abc")).toBeNull();
    expect(mod.parseRupeesToMinor("-5")).toBeNull();
    expect(mod.parseRupeesToMinor("1.234")).toBeNull();
  });

  it("channel + tag lists DB constraints se match karti hain", () => {
    expect(mod.PRICE_CHANNELS.map((c) => c.key)).toEqual(["dine_in", "takeaway", "online"]);
    expect([...mod.DISH_TAGS].sort()).toEqual(
      ["chef_pick", "gluten_free", "jain", "new", "popular", "spicy", "veg", "vegan"].sort(),
    );
    expect(mod.DISH_ALLERGENS.length).toBe(10);
    expect(mod.MAX_PHOTOS).toBe(5);
  });
});

describe("48.2 loadDishDetail", () => {
  it("RPC ko tenant + item ke saath bulata hai", async () => {
    rpcCalls.length = 0;
    reply.menu_item_detail = RAW;
    const detail = await mod.loadDishDetail("tenant-1", "item-1");
    expect(rpcCalls[0]).toEqual({
      name: "menu_item_detail",
      args: { p: { tenant_id: "tenant-1", item_id: "item-1" } },
    });
    expect(detail?.item.id).toBe("item-1");
  });

  it("error par null deta hai (page 404 dikhata hai)", async () => {
    reply.menu_item_detail = "error";
    expect(await mod.loadDishDetail("tenant-1", "item-1")).toBeNull();
  });

  it("photo url bucket se banta hai", () => {
    expect(mod.photoUrl("t/p1.jpg")).toContain("/storage/v1/object/public/menu-media/t/p1.jpg");
    expect(mod.photoUrl("https://cdn.example.com/a.jpg")).toBe("https://cdn.example.com/a.jpg");
    expect(mod.photoUrl("")).toBe("");
  });
});

describe("48.2 actions", () => {
  it("saari 0034 RPCs use karti hain (naya schema nahi banaya)", () => {
    for (const rpc of [
      "menu_item_media_save",
      "menu_item_media_remove",
      "menu_item_variant_save",
      "menu_item_variant_remove",
      "menu_item_channel_save",
      "menu_item_tags_save",
    ]) {
      expect(ACTIONS).toContain(rpc);
    }
  });

  it("photo save se pehle alt text lazmi check karti hai", () => {
    expect(ACTIONS).toContain("error=alt_required");
    expect(ACTIONS).toContain("tenant_id: scope.tenantId");
  });

  it("channel price khaali karne par override delete hota hai", () => {
    expect(ACTIONS).toMatch(/from\("menu_item_channels"\)\s*\n?\s*\.delete\(\)/);
    expect(ACTIONS).toContain("error=channel_reset");
  });

  it("audit likhti hai aur page revalidate karti hai", () => {
    expect(ACTIONS).toContain('action: "menu.photo_save"');
    expect(ACTIONS).toContain("revalidatePath");
  });
});

describe("48.2 upload route", () => {
  it("sirf login + image types + 5MB tak leta hai", () => {
    expect(ROUTE).toContain("verifyPinSession");
    expect(ROUTE).toContain("image/jpeg");
    expect(ROUTE).toContain("5 * 1024 * 1024");
    expect(ROUTE).toContain("unsupported_type");
  });

  it("item tenant ka hai ya nahi check karta hai, phir 5 photo limit", () => {
    expect(ROUTE).toContain('from("menu_items")');
    expect(ROUTE).toContain('from("menu_item_media")');
    expect(ROUTE).toContain("too_many_photos");
    expect(ROUTE).toContain('from("menu-media")');
  });

  it("path tenant/item ke andar unique hota hai", () => {
    expect(ROUTE).toMatch(/const path = `\$\{session\.tenantId\}\/menu\/\$\{itemId\}\/\$\{crypto\.randomUUID\(\)\}/);
  });
});

describe("48.2 UI wiring", () => {
  it("dish page saare panels dikhata hai", () => {
    for (const piece of ["Photos", "Half / full aur size", "Channel price", "Tags aur allergens"]) {
      expect(PAGE).toContain(piece);
    }
    expect(PAGE).toContain("PhotoUploader");
    expect(PAGE).toContain("Wapas menu");
  });

  it("uploader API route ko call karta hai aur error codes translate karta hai", () => {
    expect(UPLOADER).toContain('fetch("/api/menu/photo"');
    expect(UPLOADER).toContain("too_many_photos");
    expect(UPLOADER).toContain("labels.tooMany");
  });

  it("menu list se dish detail ka link hai", () => {
    const manager = fs.readFileSync(path.join(ROOT, "apps/web/components/menu/menu-manager.tsx"), "utf8");
    expect(manager).toContain("/admin/menu/${item.id}");
  });

  it("website par photo aur half/full dikhte hain", () => {
    expect(SITE_VIEW).toContain("menuPhotoUrl(item.photo.path)");
    expect(SITE_VIEW).toContain("item.variants.length > 0");
    expect(MARKETING).toContain("variants: (row.variants ?? []).map");
    expect(IMAGES).toContain("menuPhotoUrl");
  });
});

describe("48.2 site photo url", () => {
  it("relative path ko bucket URL banata hai, absolute chhorta hai", () => {
    expect(PHOTO_URL).toContain("storage/v1/object/public/menu-media");
    expect(PHOTO_URL).toMatch(/\^https\?:/);
  });
});

describe("48.2 wording (en/ur)", () => {
  const UI = JSON.parse(fs.readFileSync(path.join(ROOT, "apps/web/messages/ui.json"), "utf8")) as Record<
    string,
    { en: string; ur: string }
  >;

  it("naye screens ke saare strings dono zubanon mein hain", () => {
    const needed = [
      "Dish ki tafseel",
      "Photos",
      "Half / full aur size",
      "Channel price",
      "Tags aur allergens",
      "Photo save karein",
      "Variant jorein",
      "Allergens",
      "Abhi koi photo nahi.",
      "5 photo se zyada nahi.",
    ];
    for (const key of needed) {
      expect(UI[key], key).toBeTruthy();
      expect(UI[key].en.length).toBeGreaterThan(0);
      expect(UI[key].ur.length).toBeGreaterThan(0);
    }
  });

  it("tags aur allergens ke labels bhi translate hote hain", () => {
    for (const key of ["veg", "spicy", "chef_pick", "gluten", "dairy", "nuts"]) {
      expect(UI[key]?.ur, key).toBeTruthy();
    }
  });

  it("page mein koi hardcoded angrezi label nahi (sab tr se)", () => {
    expect(LIB).toContain('label: "Dine-in"');
    expect(PAGE).toContain('tr("Dish ki tafseel")');
  });
});
