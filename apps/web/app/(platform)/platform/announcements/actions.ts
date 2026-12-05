"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { writeAudit } from "@/lib/audit";
import { saveAnnouncement } from "@/lib/platform/support";

const BASE = "/platform/announcements";

/** 47.3 — platform paigham publish karta hai (sab tenants ko dikhta hai). */
export async function saveAnnouncementAction(formData: FormData): Promise<void> {
  const title = String(formData.get("title") ?? "").trim();
  const body = String(formData.get("body") ?? "").trim();
  const level = String(formData.get("level") ?? "info");
  const expiresAt = String(formData.get("expiresAt") ?? "").trim();

  if (title.length < 3 || body.length < 3) redirect(`${BASE}?error=input`);
  if (!["info", "warning", "maintenance"].includes(level)) redirect(`${BASE}?error=level`);

  const result = await saveAnnouncement({
    title,
    body,
    level: level as "info" | "warning" | "maintenance",
    expiresAt: expiresAt ? new Date(`${expiresAt}T23:59:59Z`).toISOString() : null,
  });

  if (!result.ok) redirect(`${BASE}?error=save`);

  await writeAudit({
    tenantId: "00000000-0000-0000-0000-000000000000",
    action: "platform.announcement_saved",
    entityType: "announcement",
    entityId: title.slice(0, 40),
    after: { level },
  });

  revalidatePath(BASE);
  redirect(`${BASE}?saved=1`);
}
