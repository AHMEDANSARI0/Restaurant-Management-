import { createAdminClient } from "@/lib/supabase/admin";
import { loadSiteOrderContext } from "@/lib/website/cart-server";

export const DIET_FILTERS = ["veg", "vegan", "gluten_free", "jain"] as const;
export const ALLERGEN_FILTERS = [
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

export type DietFilter = (typeof DIET_FILTERS)[number];
export type AllergenFilter = (typeof ALLERGEN_FILTERS)[number];

export type MenuFilter = { diet: DietFilter | null; free: AllergenFilter | null };

export const EMPTY_FILTER: MenuFilter = { diet: null, free: null };

/** Rating sirf tab dikhti hai jab itne approved reviews hon (pack rule). */
export const REVIEW_THRESHOLD = 5;

export type SiteMenuPhoto = {
  path: string;
  sizes: Record<string, string>;
  altEn: string;
  altUr: string;
};

export type SiteMenuVariant = { id: string; nameEn: string; nameUr: string | null; priceMinor: number };

export type SiteMenuItem = {
  id: string;
  name: string;
  nameUr: string | null;
  category: string;
  categoryUr: string | null;
  priceMinor: number;
  available: boolean;
  photo: SiteMenuPhoto | null;
  tags: string[];
  allergens: string[];
  /** 48.2 — half/full (khaali ho to sirf ek price). */
  variants: SiteMenuVariant[];
  /** 48.7 — "Extra cheese", "Teekha" waghaira. */
  modifiers: SiteModifierGroup[];
};

export type SiteModifierGroup = {
  id: string;
  name: string;
  minSelect: number;
  maxSelect: number;
  isRequired: boolean;
  options: { id: string; name: string; priceDeltaMinor: number }[];
};

export type SiteMenu = {
  items: SiteMenuItem[];
  count: number;
  filter: MenuFilter;
};

export type DeliveryCheck = {
  /** true = deliver karte hain, false = nahi, null = faisla nahi (abhi areas set nahi) */
  inZone: boolean | null;
  zoneName: string | null;
  branchName: string | null;
  feeMinor: number | null;
  minOrderMinor: number | null;
  freeDeliveryMinor: number | null;
  etaMinutes: number | null;
  areas: string[];
};

export type SiteReview = {
  id: string;
  rating: number;
  body: string | null;
  customerName: string | null;
  reply: string | null;
  itemName: string | null;
  createdAt: string;
};

export type SiteReviews = {
  reviews: SiteReview[];
  count: number;
  /** null jab tak 5 approved reviews na hon */
  average: number | null;
};

export type MarketingActionResult<T = object> = ({ ok: true } & T) | { ok: false; error: string };

function isDiet(value: string): value is DietFilter {
  return (DIET_FILTERS as readonly string[]).includes(value);
}

function isAllergen(value: string): value is AllergenFilter {
  return (ALLERGEN_FILTERS as readonly string[]).includes(value);
}

/** `?diet=veg&free=nuts` — ghalat value chup-chaap ignore hoti hai (URL se koi error nahi). */
export function parseMenuFilter(search: Record<string, string | string[] | undefined> | null): MenuFilter {
  const read = (key: string): string => {
    const raw = search?.[key];
    const value = Array.isArray(raw) ? raw[0] : raw;
    return (value ?? "").trim().toLowerCase();
  };

  const diet = read("diet");
  const free = read("free");

  return {
    diet: isDiet(diet) ? diet : null,
    free: isAllergen(free) ? free : null,
  };
}

export function filterQuery(filter: MenuFilter): string {
  const parts: string[] = [];
  if (filter.diet) parts.push(`diet=${filter.diet}`);
  if (filter.free) parts.push(`free=${filter.free}`);
  return parts.join("&");
}

/** Filter chip ka link: baqi filters barqarar, yeh toggle hota hai. */
export function toggleFilterHref(
  basePath: string,
  filter: MenuFilter,
  change: { diet?: DietFilter; free?: AllergenFilter },
): string {
  const next: MenuFilter = { ...filter };
  if (change.diet !== undefined) next.diet = next.diet === change.diet ? null : change.diet;
  if (change.free !== undefined) next.free = next.free === change.free ? null : change.free;

  const query = filterQuery(next);
  return query ? `${basePath}?${query}` : basePath;
}

export function ratingSummary(count: number, average: number | null): { average: number | null; count: number } {
  return { average: count >= REVIEW_THRESHOLD ? average : null, count };
}

export function canSubmitReview(input: {
  rating: number;
  orderToken: string;
  itemId: string;
  body?: string;
}): string | null {
  if (!Number.isInteger(input.rating) || input.rating < 1 || input.rating > 5) return "rating";
  if (!/^[0-9a-f-]{36}$/i.test(input.orderToken.trim())) return "token";
  if (!/^[0-9a-f-]{36}$/i.test(input.itemId.trim())) return "item";
  if ((input.body ?? "").trim().length > 600) return "too_long";
  return null;
}

export function canSubmitContact(input: { name: string; phone: string; message: string }): string | null {
  const name = input.name.trim();
  const phone = input.phone.replace(/[^0-9+]/g, "");
  const message = input.message.trim();

  if (name.length < 2 || name.length > 80) return "name";
  if (phone.length < 7 || phone.length > 20) return "phone";
  if (message.length < 5) return "too_short";
  if (message.length > 1000) return "too_long";
  return null;
}

export function slugIsSafe(slug: string): boolean {
  return /^[a-z0-9][a-z0-9-]{0,48}$/i.test(slug);
}

type PhotoRow = { path: string; sizes: Record<string, string>; alt_en: string; alt_ur: string };

function mapPhoto(raw: PhotoRow | null): SiteMenuPhoto | null {
  if (!raw?.path) return null;
  return {
    path: raw.path,
    sizes: raw.sizes ?? {},
    altEn: raw.alt_en,
    altUr: raw.alt_ur,
  };
}

export async function loadSiteMenu(slug: string, filter: MenuFilter = EMPTY_FILTER): Promise<SiteMenu> {
  if (!slugIsSafe(slug)) return { items: [], count: 0, filter };

  const admin = createAdminClient();
  const { data, error } = await admin.rpc("site_menu", {
    p_tenant_slug: slug,
    p_diet: filter.diet,
    p_free: filter.free,
    p_channel: "online",
  });

  if (error || !data) return { items: [], count: 0, filter };

  const raw = data as {
    items: {
      id: string;
      name: string;
      name_ur: string | null;
      category: string;
      category_ur: string | null;
      price_minor: number;
      available: boolean;
      photo: PhotoRow | null;
      tags: string[];
      allergens: string[];
      variants?: { id: string; name_en: string; name_ur: string | null; price_minor: number }[] | null;
      modifiers?:
        | {
            id: string;
            name: string;
            name_ur: string | null;
            min_select: number;
            max_select: number;
            is_required: boolean;
            options: { id: string; name: string; name_ur: string | null; price_delta_minor: number }[] | null;
          }[]
        | null;
    }[];
  };

  const items = (raw.items ?? []).map((row) => ({
    id: row.id,
    name: row.name,
    nameUr: row.name_ur ?? null,
    category: row.category,
    categoryUr: row.category_ur ?? null,
    priceMinor: Number(row.price_minor ?? 0),
    available: Boolean(row.available),
    photo: mapPhoto(row.photo),
    tags: row.tags ?? [],
    allergens: row.allergens ?? [],
    variants: (row.variants ?? []).map((variant) => ({
      id: variant.id,
      nameEn: variant.name_en,
      nameUr: variant.name_ur ?? null,
      priceMinor: Number(variant.price_minor ?? 0),
    })),
    // 48.7 — guest inhein cart mein chun sakta hai
    modifiers: (row.modifiers ?? [])
      .map((group) => ({
        id: group.id,
        name: group.name,
        minSelect: Number(group.min_select ?? 0),
        maxSelect: Number(group.max_select ?? 1),
        isRequired: Boolean(group.is_required),
        options: (group.options ?? []).map((option) => ({
          id: option.id,
          name: option.name,
          priceDeltaMinor: Number(option.price_delta_minor ?? 0),
        })),
      }))
      .filter((group) => group.options.length > 0),
  }));

  return { items, count: items.length, filter };
}

export async function loadDeliveryCheck(slug: string, area: string): Promise<DeliveryCheck> {
  const empty: DeliveryCheck = {
    inZone: null,
    zoneName: null,
    branchName: null,
    feeMinor: null,
    minOrderMinor: null,
    freeDeliveryMinor: null,
    etaMinutes: null,
    areas: [],
  };
  if (!slugIsSafe(slug)) return empty;

  const admin = createAdminClient();
  const { data, error } = await admin.rpc("site_delivery_check", {
    p_tenant_slug: slug,
    p_area: area,
  });

  if (error || !data) return empty;

  const raw = data as {
    in_zone: boolean | null;
    zone_name?: string;
    branch_name?: string;
    fee_minor?: number;
    min_order_minor?: number;
    free_delivery_minor?: number | null;
    eta_minutes?: number;
    areas?: string[];
  };

  return {
    inZone: raw.in_zone === null ? null : Boolean(raw.in_zone),
    zoneName: raw.zone_name ?? null,
    branchName: raw.branch_name ?? null,
    feeMinor: raw.fee_minor ?? null,
    minOrderMinor: raw.min_order_minor ?? null,
    freeDeliveryMinor: raw.free_delivery_minor ?? null,
    etaMinutes: raw.eta_minutes ?? null,
    areas: raw.areas ?? [],
  };
}

export async function loadSiteReviews(slug: string, limit = 12): Promise<SiteReviews> {
  if (!slugIsSafe(slug)) return { reviews: [], count: 0, average: null };

  const admin = createAdminClient();
  const { data, error } = await admin.rpc("site_reviews", {
    p_tenant_slug: slug,
    p_limit: limit,
  });

  if (error || !data) return { reviews: [], count: 0, average: null };

  const raw = data as {
    reviews: {
      id: string;
      rating: number;
      body: string | null;
      customer_name: string | null;
      reply: string | null;
      item_name: string | null;
      created_at: string;
    }[];
    count: number;
    average: number | string | null;
  };

  const reviews = (raw.reviews ?? []).map((row) => ({
    id: row.id,
    rating: Number(row.rating),
    body: row.body,
    customerName: row.customer_name,
    reply: row.reply,
    itemName: row.item_name,
    createdAt: row.created_at,
  }));

  const count = Number(raw.count ?? reviews.length);
  const average = raw.average === null || raw.average === undefined ? null : Number(raw.average);

  return { reviews, ...ratingSummary(count, average) };
}

export type SiteLiveData = {
  basePath: string;
  menu: SiteMenu;
  /** 48.3 — website cart ke liye: order khula hai ya band, aur currency. */
  order: { canOrder: boolean; currency: string };
  reviews: SiteReviews;
  delivery: DeliveryCheck;
  orderToken: string | null;
  orderItems: { id: string; name: string }[];
};

/**
 * Order receipt ka `?token=` — sirf usi order ki dishes wapas aati hain.
 * Token galat/adhoora ho to form hi nahi dikhta (koi "review likh dein" ka jhoota rasta nahi).
 */
export async function loadOrderForReview(
  slug: string,
  token: string,
): Promise<{ items: { id: string; name: string }[]; token: string } | null> {
  if (!slugIsSafe(slug) || !/^[0-9a-f-]{36}$/i.test(token)) return null;

  const admin = createAdminClient();
  const { data: tenant } = await admin.from("tenants").select("id, status").eq("slug", slug).maybeSingle();
  if (!tenant || tenant.status === "suspended" || tenant.status === "cancelled") return null;

  const { data: order } = await admin
    .from("orders")
    .select("id, status")
    .eq("tenant_id", tenant.id)
    .eq("public_token", token)
    .maybeSingle();

  if (!order || !["served", "completed"].includes(String(order.status))) return null;

  const { data: lines } = await admin
    .from("order_items")
    .select("menu_item_id, name")
    .eq("tenant_id", tenant.id)
    .eq("order_id", order.id)
    .not("menu_item_id", "is", null);

  const items = (lines ?? [])
    .filter((line) => line.menu_item_id)
    .map((line) => ({ id: String(line.menu_item_id), name: String(line.name) }));

  if (items.length === 0) return null;
  return { items, token };
}

export async function loadSiteLive(
  slug: string,
  basePath: string,
  search: Record<string, string | string[] | undefined> | null,
): Promise<SiteLiveData> {
  const filter = parseMenuFilter(search);
  const rawArea = search?.area;
  const area = (Array.isArray(rawArea) ? rawArea[0] : rawArea) ?? "";
  const rawToken = search?.token;
  const token = (Array.isArray(rawToken) ? rawToken[0] : rawToken) ?? "";

  const [menu, reviews, delivery] = await Promise.all([
    loadSiteMenu(slug, filter),
    loadSiteReviews(slug),
    loadDeliveryCheck(slug, area.slice(0, 60)),
  ]);

  const order = token ? await loadOrderForReview(slug, token) : null;

  const orderContext = await loadSiteOrderContext(slug);

  return {
    basePath,
    menu,
    order: { canOrder: orderContext.canOrder, currency: orderContext.currency },
    reviews,
    delivery,
    orderToken: order?.token ?? null,
    orderItems: order?.items ?? [],
  };
}

function errorCode(message: string | undefined): string {
  const text = (message ?? "").toLowerCase();
  if (text.includes("restaurant not found")) return "not_found";
  if (text.includes("order token is required")) return "token";
  if (text.includes("order not found")) return "token";
  if (text.includes("order not finished")) return "not_finished";
  if (text.includes("was not in the order")) return "not_in_order";
  if (text.includes("rating must be")) return "rating";
  if (text.includes("review is too short")) return "too_short";
  if (text.includes("name is too short")) return "name";
  if (text.includes("phone is not valid")) return "phone";
  if (text.includes("message is too short")) return "too_short";
  if (text.includes("message is too long")) return "too_long";
  return "failed";
}

export async function submitSiteContact(input: {
  slug: string;
  name: string;
  phone: string;
  message: string;
}): Promise<MarketingActionResult<{ duplicate: boolean }>> {
  const problem = canSubmitContact(input);
  if (problem) return { ok: false, error: problem };
  if (!slugIsSafe(input.slug)) return { ok: false, error: "not_found" };

  const admin = createAdminClient();
  const { data, error } = await admin.rpc("site_contact_submit", {
    p: {
      tenant_slug: input.slug,
      name: input.name.trim(),
      phone: input.phone.trim(),
      message: input.message.trim(),
    },
  });

  if (error || !data) return { ok: false, error: errorCode(error?.message) };

  const row = data as { id: string; duplicate: boolean };
  return { ok: true, duplicate: Boolean(row.duplicate) };
}

export async function submitSiteReview(input: {
  slug: string;
  orderToken: string;
  itemId: string;
  rating: number;
  body?: string;
  customerName?: string;
}): Promise<MarketingActionResult<{ status: "pending" }>> {
  const problem = canSubmitReview(input);
  if (problem) return { ok: false, error: problem };
  if (!slugIsSafe(input.slug)) return { ok: false, error: "not_found" };

  const admin = createAdminClient();
  const { data, error } = await admin.rpc("site_review_submit", {
    p: {
      tenant_slug: input.slug,
      order_token: input.orderToken.trim(),
      item_id: input.itemId.trim(),
      rating: input.rating,
      body: (input.body ?? "").trim(),
      customer_name: (input.customerName ?? "").trim(),
    },
  });

  if (error || !data) return { ok: false, error: errorCode(error?.message) };

  return { ok: true, status: "pending" };
}
