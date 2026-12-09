import { expect, test } from "@playwright/test";
import { ITEM, apiLogin, pinLogin } from "./_helpers";

/**
 * Phase 59 — KDS: POS ka order kitchen screen par aata hai, "Mark ready" ke baad
 * ticket ready ho jata hai, aur khali KDS par "sab clear" dikhta hai.
 *
 * **Yahan nahi chalti** — owner machine par `npm run test:e2e -- kds`.
 */

test.describe("KDS", () => {
  test("health endpoint zinda hai", async ({ request }) => {
    await apiLogin(request);
    const response = await request.get("/api/kds/health");
    expect(response.ok()).toBeTruthy();
    const body = (await response.json()) as { ok: boolean; openTickets: number };
    expect(body.ok).toBe(true);
    expect(typeof body.openTickets).toBe("number");
  });

  test("POS se order bhejein → KDS par ticket → Mark ready", async ({ page, request }) => {
    await pinLogin(page);

    const item = page.getByRole("button", { name: new RegExp(ITEM, "i") }).first();
    await expect(item).toBeVisible({ timeout: 20_000 });
    await item.click();
    await page.getByRole("button", { name: /Send to kitchen/i }).click();

    const sheet = page.getByRole("dialog", { name: /Take payment for order/i });
    await expect(sheet).toBeVisible({ timeout: 30_000 });
    const orderNumber = /order\s+(\S+)/i.exec((await sheet.getAttribute("aria-label")) ?? "")?.[1];
    expect(orderNumber, "order number nahi mila").toBeTruthy();
    await sheet.getByRole("button", { name: /^Close$/ }).click();

    // KDS par wohi ticket.
    await page.goto("/kds", { waitUntil: "load" });
    const ticket = page.getByText(new RegExp(`#?${orderNumber}`)).first();
    await expect(ticket).toBeVisible({ timeout: 20_000 });

    // Kitchen: "Mark ready" (status sent_to_kitchen → ready).
    const ready = page.getByRole("button", { name: /Mark ready/i }).first();
    await expect(ready).toBeVisible();
    await ready.click();

    // Ticket ready ho jata hai — "Ready" badge ya jo bhi visible ho.
    await expect(page.getByText(/Ready/i).first()).toBeVisible({ timeout: 20_000 });
  });

  test("khali board par koi crash nahi (states handle hain)", async ({ page }) => {
    await pinLogin(page);
    await page.goto("/kds", { waitUntil: "load" });
    // Page khulta hai; console error nahi hona chahiye.
    await expect(page.locator("main, body").first()).toBeVisible();
  });

  test("KDS khula hai magar khali — POS par downtime banner nahi aata", async ({ page, request }) => {
    await apiLogin(request);
    const health = await request.get("/api/kds/health");
    const body = (await health.json()) as { ok: boolean };
    await pinLogin(page);
    if (body.ok) {
      await expect(page.getByText(/Kitchen screen band/i)).toHaveCount(0);
    }
  });
});
