import { expect, type APIRequestContext, type Page } from "@playwright/test";

/**
 * Phase 59 — e2e helpers.
 *
 * **Ye specs is workspace mein nahi chalti** (yahan DB, Supabase aur browser nahi).
 * Owner machine par:
 *   npm run dev                      (dev tenant `demo`, PIN 1234)
 *   npx playwright install chromium
 *   npm run test:e2e
 *
 * Env:
 *   BASE_URL      default http://localhost:3000
 *   E2E_PIN       default 1234
 *   E2E_ITEM      menu item ka naam jo click karna hai (default "Chicken Karahi")
 */

export const PIN = process.env.E2E_PIN ?? "1234";
export const ITEM = process.env.E2E_ITEM ?? "Chicken Karahi";

/** PIN keypad se login — session cookie mil jati hai. */
export async function pinLogin(page: Page): Promise<void> {
  await page.goto("/pin", { waitUntil: "load" });
  for (const digit of PIN.split("")) {
    await page.getByRole("button", { name: digit, exact: true }).click();
  }
  await page.waitForURL(/\/(pos|waiter|kds|shift)/, { timeout: 30_000 });
}

/**
 * Doosre spec file ke liye same session: API context par cookie set karta hai.
 * (Playwright ka `request` fixture page ka cookie jar share karta hai, phir bhi
 *  din ke flow ke liye explicit login behtar hai.)
 */
export async function apiLogin(request: APIRequestContext): Promise<void> {
  const response = await request.post("/api/auth/pin", { data: { pin: PIN } });
  expect(response.ok(), `PIN login fail (status ${response.status()})`).toBeTruthy();
}

/** Menu ka pehla item cart mein daalna (POS terminal). */
export async function addFirstItem(page: Page): Promise<void> {
  const item = page.getByRole("button", { name: new RegExp(ITEM, "i") }).first();
  await expect(item).toBeVisible({ timeout: 15_000 });
  await item.click();
  await expect(page.getByRole("heading", { name: /Order \(bill\)/i })).toBeVisible();
}

/** Ek naya uuid — draft/order ke liye. */
export function uuid(): string {
  return crypto.randomUUID();
}

/** Business date `YYYY-MM-DD` (tenant timezone Asia/Karachi). */
export function businessDate(offsetDays = 0): string {
  const now = new Date(Date.now() + 5 * 60 * 60 * 1000 + offsetDays * 86_400_000);
  return now.toISOString().slice(0, 10);
}
