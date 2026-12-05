import { NextResponse, type NextRequest } from "next/server";
import { cookies } from "next/headers";
import { createAdminClient } from "@/lib/supabase/admin";
import { PIN_SESSION_COOKIE, verifyPinSession } from "@/lib/session";
import { error as logError } from "@/lib/logger";
import { MAX_PHOTOS } from "@/lib/menu/detail";

const MAX_BYTES = 5 * 1024 * 1024;
const ALLOWED = new Set(["image/jpeg", "image/png", "image/webp"]);

/** 48.2 — dish photo upload (`menu-media` bucket). Sirf path wapas karta hai; DB row
 *  savePhotoAction likhta hai, is liye adhoora upload DB mein kachra nahi chhorta. */
export async function POST(request: NextRequest): Promise<NextResponse> {
  const cookieStore = await cookies();
  const token = cookieStore.get(PIN_SESSION_COOKIE)?.value;
  const session = token ? await verifyPinSession(token) : null;

  if (!session || !session.tenantId) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  const form = await request.formData();
  const file = form.get("file");
  const itemId = String(form.get("itemId") ?? "");

  if (!(file instanceof File) || !itemId) {
    return NextResponse.json({ error: "file_required" }, { status: 400 });
  }

  if (!ALLOWED.has(file.type)) {
    return NextResponse.json({ error: "unsupported_type" }, { status: 415 });
  }

  if (file.size > MAX_BYTES) {
    return NextResponse.json({ error: "file_too_large" }, { status: 413 });
  }

  const supabase = createAdminClient();

  const { data: item } = await supabase
    .from("menu_items")
    .select("id")
    .eq("id", itemId)
    .eq("tenant_id", session.tenantId)
    .maybeSingle();

  if (!item) {
    return NextResponse.json({ error: "item_not_found" }, { status: 404 });
  }

  const { count } = await supabase
    .from("menu_item_media")
    .select("id", { count: "exact", head: true })
    .eq("tenant_id", session.tenantId)
    .eq("item_id", itemId)
    .eq("is_active", true);

  if ((count ?? 0) >= MAX_PHOTOS) {
    return NextResponse.json({ error: "too_many_photos" }, { status: 409 });
  }

  const extension = file.type === "image/png" ? "png" : file.type === "image/webp" ? "webp" : "jpg";
  const path = `${session.tenantId}/menu/${itemId}/${crypto.randomUUID()}.${extension}`;

  const { error } = await supabase.storage
    .from("menu-media")
    .upload(path, await file.arrayBuffer(), { contentType: file.type, upsert: false });

  if (error) {
    logError("menu.photo.upload_failed", { error: error.message });
    return NextResponse.json({ error: "upload_failed" }, { status: 500 });
  }

  return NextResponse.json({ path });
}
