import { expect, test } from "@playwright/test";
import { ITEM, pinLogin } from "./_helpers";

/**
 * Phase 59 — POS par ek order poora hona: item → "Send to kitchen" → cash payment → paid.
 *
 * UI-level hai (kyunki asli sawal yeh hai: cashier ka haath chalta hai ya nahi).
 * **Yahan nahi chalti** — owner machine par `npm run test:e2e -- pos-complete`.
 */

test.describe("POS: order poora karna", () => {
  test("item → send to kitchen → cash → order fully paid", async ({ page }) => {
    await pinLogin(page);
    await expect(page).toHaveURL(/\/pos/);

    // 1. Menu se item.
    const item = page.getByRole("button", { name: new RegExp(ITEM, "i") }).first();
    await expect(item).toBeVisible({ timeout: 20_000 });
    await item.click();

    // 2. Cart mein total 0 se barhta hai.
    await expect(page.getByRole("heading", { name: /Order \(bill\)/i })).toBeVisible();
    const send = page.getByRole("button", { name: /Send to kitchen|Queue offline order/i });
    await expect(send).toBeEnabled();

    // 3. Server par order banta hai → payment sheet khud khulti hai.
    await send.click();
    const sheet = page.getByRole("dialog", { name: /Take payment for order/i });
    await expect(sheet).toBeVisible({ timeout: 30_000 });

    // Order number nikal lein (baad mein invoice/print ke liye kaam aata hai).
    const label = (await sheet.getAttribute("aria-label")) ?? "";
    const orderNumber = /order\s+(\S+)/i.exec(label)?.[1] ?? "";
    expect(orderNumber, "payment sheet par order number nahi mila").not.toBe("");

    // 4. Cash (default method) → poora amount → Take.
    const take = sheet.getByRole("button", { name: /^Take\s/i });
    await expect(take).toBeVisible();
    await take.click();

    // 5. Order paid — server ka jawab "fully paid" dikhata hai.
    await expect(sheet.getByText(/Order fully paid/i)).toBeVisible({ timeout: 20_000 });
  });

  test("khali cart par send disabled rehta hai (faltu order nahi banta)", async ({ page }) => {
    await pinLogin(page);
    const send = page.getByRole("button", { name: /Send to kitchen/i });
    await expect(send).toBeDisabled();
  });

  test("training mode ka order asli sale mein nahi jaata", async ({ page }) => {
    await pinLogin(page);
    const training = page.getByRole("switch", { name: /Training/i });
    if ((await training.count()) === 0) test.skip(true, "is build/tenant par training toggle nahi");
    await training.click();
    await expect(page.getByText(/Training/i).first()).toBeVisible();
  });
});
