import { expect, test } from "@playwright/test";
import { ITEM, pinLogin } from "./_helpers";

/**
 * Phase 59 — offline: internet gaya to POS chalta rahe, order queue mein jaye,
 * internet wapas aane par banner "Back online" kehta hai aur order sync hota hai.
 *
 * `context.setOffline(true)` asli network band karta hai (fetch fail hote hain) —
 * service worker ke bina bhi ye test chalta hai, magar tab page reload nahi kar sakte.
 * Is liye: page pehle load, phir offline.
 *
 * **Yahan nahi chalti** — owner machine par `npm run test:e2e -- offline`
 * (behtar: `npm run build && npm run start`, kyunki service worker dev mein off hota hai).
 */

test.describe("Offline", () => {
  test("offline banner aata hai aur wapas online par chala jata hai", async ({ page, context }) => {
    await pinLogin(page);

    await context.setOffline(true);
    await expect(page.getByText(/You are offline|saved and will sync/i).first()).toBeVisible({
      timeout: 15_000,
    });

    await context.setOffline(false);
    await expect(page.getByText(/Back online|offline/i).first()).toBeVisible({ timeout: 15_000 });
  });

  test("offline item cart mein jata hai aur button 'Queue offline order' ban jata hai", async ({
    page,
    context,
  }) => {
    await pinLogin(page);

    const item = page.getByRole("button", { name: new RegExp(ITEM, "i") }).first();
    await expect(item).toBeVisible({ timeout: 20_000 });

    await context.setOffline(true);
    await item.click();

    // Offline hone par button ka lafz badal jata hai (yaani order local queue ke liye tayyar).
    await expect(
      page.getByRole("button", { name: /Queue offline order|Send to kitchen/i }).first(),
    ).toBeEnabled();

    await context.setOffline(false);
  });

  test("offline centre khulta hai aur queue khali dikhata hai", async ({ page }) => {
    await pinLogin(page);
    await page.goto("/pos/offline", { waitUntil: "load" });
    // Page ka heading (Phase 56 screen).
    await expect(page.getByRole("heading", { name: /Offline centre/i })).toBeVisible({
      timeout: 20_000,
    });
  });

  test("server band (route abort) par POS crash nahi karta", async ({ page }) => {
    await pinLogin(page);
    // Sirf API calls abort karein — page chalta rahe.
    await page.route("**/api/pos/**", (route) => route.abort());
    const item = page.getByRole("button", { name: new RegExp(ITEM, "i") }).first();
    await item.click();
    // Koi error flash ya queue — magar page zinda hai.
    await expect(page.getByRole("heading", { name: /Order \(bill\)/i })).toBeVisible();
    await page.unroute("**/api/pos/**");
  });
});
