/**
 * 48.2 — dish photo ka public URL. `sizes` khali ho (jo abhi aam hai) to seedha
 * bucket se serve karte hain; path pehle se full URL ho to wohi chalega.
 * (Alag file is liye ke unit tests bina alias ke import kar sakein.)
 */
export function menuPhotoUrl(path: string): string {
  const clean = (path ?? "").trim();
  if (!clean) return "";
  if (/^https?:\/\//i.test(clean)) return clean;
  const base = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
  return `${base}/storage/v1/object/public/menu-media/${clean.replace(/^\/+/, "")}`;
}
