/**
 * Phase 57 — IP ko hash karke rakhte hain, poora nahi.
 *
 * Security event mein "same IP se 5 dafa ghalat PIN" jaan-na kaafi hai; poora IP
 * PII hai aur uski zaroorat nahi. FNV-1a — salt ke baghair bhi wahi IP wahi hash
 * deta hai, is liye pattern pehchana ja sakta hai.
 */
export function hashIpForEvent(ip: string | null | undefined): string | null {
  if (!ip) return null;
  const raw = ip.split(",")[0]?.trim() ?? "";
  if (!raw) return null;

  let hash = 0x811c9dc5;
  for (let i = 0; i < raw.length; i += 1) {
    hash ^= raw.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return `h${hash.toString(16).padStart(8, "0")}`;
}
