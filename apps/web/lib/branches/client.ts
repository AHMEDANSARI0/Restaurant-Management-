"use client";

import { BRANCH_COOKIE } from "@/lib/branches/scope";

/** Client-side: chosen branch ko cookie mein likhta hai (1 saal). */
export async function setBranchCookie(branchId: string): Promise<void> {
  const safe = branchId.replace(/[^a-zA-Z0-9-]/g, "").slice(0, 64);
  if (!safe) return;

  document.cookie = `${BRANCH_COOKIE}=${safe}; path=/; max-age=${60 * 60 * 24 * 365}; samesite=lax`;

  // Server action ke baghair bhi kaam kare — layout ko batadein
  // (router.refresh() caller karta hai).
}
