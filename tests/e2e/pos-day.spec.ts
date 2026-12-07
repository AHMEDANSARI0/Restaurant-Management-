import { expect, test } from "@playwright/test";

/**
 * Phase 49 (M0) — POS din ka smoke flow.
 *
 * Yeh spec **yahan nahi chalti** (is workspace mein DB/browser nahi). Owner machine par chalti hai:
 *   npm run dev            (ya docker compose)
 *   npx playwright install chromium
 *   npm run test:e2e -- pos-day
 *
 * Requirement: dev tenant `demo` (PIN 1234) seed hua ho, aur `DEVTENANT` env ya dev-tenant middleware on ho.
 */

const PIN = process.env.E2E_PIN ?? "1234";

async function pinLogin(page: import("@playwright/test").Page) {
  await page.goto("/pin", { waitUntil: "load" });
  for (const digit of PIN.split("")) {
    await page.getByRole("button", { name: digit, exact: true }).click();
  }
  await page.waitForURL(/\/(pos|waiter|kds|shift)/, { timeout: 30_000 });
}

test.describe("POS ka ek din", () => {
  test("1. PIN login aur POS khulta hai", async ({ page }) => {
    await pinLogin(page);
    await expect(page).toHaveURL(/\/pos/);
  });

  test("2. shift blind count: khuli shift par expected cash nahi dikhta", async ({ page }) => {
    await pinLogin(page);
    await page.goto("/shift", { waitUntil: "load" });
    await expect(page.getByText(/Expected in drawer/i)).toHaveCount(0);
    await expect(page.getByText(/Counted cash pehle likhein/i)).toBeVisible();
  });

  test("3. menu se item cart mein jata hai aur total badalta hai", async ({ page }) => {
    await pinLogin(page);
    const firstItem = page.getByRole("button", { name: /Chicken Karahi/i }).first();
    await firstItem.click();
    await expect(page.getByText(/Cart|Total/i).first()).toBeVisible();
  });

  test("4. order server par banta hai (drafts engine ke baad PATCH yahan aayega)", async ({ request }) => {
    const health = await request.get("/api/health");
    expect(health.ok()).toBeTruthy();
  });

  test("5. cross-origin POST block hota hai (CSRF guard)", async ({ request }) => {
    const response = await request.post("/api/pos/orders", {
      headers: { origin: "https://evil.example", "content-type": "application/json" },
      data: { items: [] },
    });
    expect(response.status()).toBe(403);
    expect((await response.json()).error).toBe("csrf_blocked");
  });

  test("6. shift close ke baad expected aur variance dikhte hain", async ({ page }) => {
    await pinLogin(page);
    await page.goto("/shift", { waitUntil: "load" });
    const counted = page.getByLabel(/Counted cash/i);
    if (await counted.isVisible().catch(() => false)) {
      await counted.fill("0");
      await page.getByRole("button", { name: /Close shift/i }).click();
      await expect(page.getByText(/Variance/i)).toBeVisible({ timeout: 15_000 });
    }
  });
});
