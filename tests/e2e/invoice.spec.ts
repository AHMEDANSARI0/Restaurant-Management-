import { expect, test } from "@playwright/test";
import { ITEM, pinLogin } from "./_helpers";

/**
 * Phase 59 — invoice: A4 print page + PDF download.
 *
 * Flow: POS par order + cash payment → payment sheet par "Print receipt" / "PDF invoice"
 * links aate hain → `/print/invoice/<orderId>` khulta hai → `/api/invoices/<orderId>`
 * asli PDF deta hai (`%PDF-` se shuru, `application/pdf`).
 *
 * **Yahan nahi chalti** — owner machine par `npm run test:e2e -- invoice`.
 */

async function paidOrderId(page: import("@playwright/test").Page): Promise<string> {
  await pinLogin(page);
  const item = page.getByRole("button", { name: new RegExp(ITEM, "i") }).first();
  await expect(item).toBeVisible({ timeout: 20_000 });
  await item.click();
  await page.getByRole("button", { name: /Send to kitchen/i }).click();

  const sheet = page.getByRole("dialog", { name: /Take payment for order/i });
  await expect(sheet).toBeVisible({ timeout: 30_000 });
  await sheet.getByRole("button", { name: /^Take\s/i }).click();
  await expect(sheet.getByText(/Order fully paid/i)).toBeVisible({ timeout: 20_000 });

  const receiptLink = sheet.getByRole("link", { name: /Print receipt/i });
  await expect(receiptLink).toBeVisible();
  const href = (await receiptLink.getAttribute("href")) ?? "";
  const orderId = href.split("/").pop() ?? "";
  expect(orderId, "receipt link se orderId nahi mila").toMatch(/[0-9a-f-]{36}/);
  return orderId;
}

test.describe("Invoice / print", () => {
  test("PDF invoice download hota hai (asli PDF bytes)", async ({ page, request }) => {
    const orderId = await paidOrderId(page);

    const pdf = await request.get(`/api/invoices/${orderId}`);
    expect(pdf.status()).toBe(200);
    expect(pdf.headers()["content-type"]).toContain("application/pdf");
    expect(pdf.headers()["content-disposition"]).toContain("attachment");
    expect(pdf.headers()["content-disposition"]).toContain(".pdf");

    const body = await pdf.body();
    expect(body.length).toBeGreaterThan(1000);
    expect(body.subarray(0, 5).toString("latin1")).toBe("%PDF-");
    // Aakhir mein %%EOF (writer ka aakhri byte).
    expect(body.subarray(-32).toString("latin1")).toContain("%%EOF");
  });

  test("A5 size alag page dimensions deta hai (chhota bill)", async ({ page, request }) => {
    const orderId = await paidOrderId(page);
    const a4 = await (await request.get(`/api/invoices/${orderId}`)).text();
    const a5 = await (await request.get(`/api/invoices/${orderId}?size=A5`)).text();

    // A4 = 595x842 pt, A5 = 420x595 pt (MediaBox se check).
    expect(a4).toContain("595");
    expect(a4).toContain("842");
    expect(a5).toContain("420");
    expect(a5).toContain("595");
  });

  test("invoice number format INV-YYYYMMDD-NNNN hai", async ({ page, request }) => {
    const orderId = await paidOrderId(page);
    const text = await (await request.get(`/api/invoices/${orderId}`)).text();
    expect(text).toMatch(/INV-\d{8}-\d{4}/);
  });

  test("print page khulta hai aur toolbar print par chhup jata hai", async ({ page }) => {
    const orderId = await paidOrderId(page);
    await page.goto(`/print/invoice/${orderId}`, { waitUntil: "load" });

    await expect(page.getByRole("heading", { name: /INVOICE/i })).toBeVisible();
    await expect(page.getByRole("link", { name: /Download PDF/i })).toBeVisible();

    // Print media mein .no-print gayab.
    await page.emulateMedia({ media: "print" });
    await expect(page.getByRole("link", { name: /Download PDF/i })).toBeHidden();
    await page.emulateMedia({ media: "screen" });
  });

  test("doosre tenant ka order / galat uuid — 404/403, 500 nahi", async ({ playwright, baseURL }) => {
    const fresh = await playwright.request.newContext({ baseURL });
    const anon = await fresh.get(`/api/invoices/00000000-0000-4000-8000-000000000000`);
    expect([401, 403, 404]).toContain(anon.status());
    await fresh.dispose();
  });
});
