import { expect, test } from "@playwright/test";
import { apiLogin, uuid } from "./_helpers";

/**
 * Phase 59 — drafts (held orders): banao → list → hold → recall → chhor do,
 * aur version conflict par 409 (do cashier ek draft par na likhein).
 *
 * Contract jo test hota hai (Phase 26/27 ka):
 *   POST   /api/pos/drafts          → 201 `{ id, rowVersion }`
 *   GET    /api/pos/drafts          → `{ drafts: DraftSummary[] }` (sirf draft+held)
 *   POST   /api/pos/drafts/:id      → `{ status: "held" | "draft" | "abandoned" }`
 *   PATCH  /api/pos/drafts/:id      → `{ expectedVersion, lines }`, galat version = 409
 *   DELETE /api/pos/drafts/:id      → abandoned (delete nahi, record rehta hai)
 *
 * **Yahan nahi chalti** — owner machine par `npm run test:e2e -- drafts`.
 */

const deviceId = `e2e-${Date.now()}`;

test.describe("POS drafts", () => {
  test("draft banti hai, list mein aati hai, hold/recall chalta hai, chhut jati hai", async ({
    request,
  }) => {
    await apiLogin(request);

    const created = await request.post("/api/pos/drafts", {
      data: { deviceId, orderType: "dine_in", label: "E2E table 1" },
    });
    expect(created.status()).toBe(201);
    const draft = (await created.json()) as { id: string; rowVersion: number };
    expect(draft.id).toBeTruthy();
    expect(draft.rowVersion).toBeGreaterThanOrEqual(1);

    const list = await request.get("/api/pos/drafts");
    expect(list.ok()).toBeTruthy();
    const body = (await list.json()) as { drafts: Array<{ id: string; status: string }> };
    const mine = body.drafts.find((row) => row.id === draft.id);
    expect(mine, "naya draft list mein nahi aaya").toBeTruthy();
    expect(mine?.status).toBe("draft");

    const held = await request.post(`/api/pos/drafts/${draft.id}`, { data: { status: "held" } });
    expect(held.ok()).toBeTruthy();

    const afterHold = (await (await request.get("/api/pos/drafts")).json()) as {
      drafts: Array<{ id: string; status: string }>;
    };
    expect(afterHold.drafts.find((row) => row.id === draft.id)?.status).toBe("held");

    const recalled = await request.post(`/api/pos/drafts/${draft.id}`, { data: { status: "draft" } });
    expect(recalled.ok()).toBeTruthy();

    // Abandon — record rehta hai, list se hat jata hai.
    const abandoned = await request.delete(`/api/pos/drafts/${draft.id}`);
    expect(abandoned.ok()).toBeTruthy();

    const afterAbandon = (await (await request.get("/api/pos/drafts")).json()) as {
      drafts: Array<{ id: string }>;
    };
    expect(afterAbandon.drafts.some((row) => row.id === draft.id)).toBe(false);
  });

  test("purana version par PATCH 409 deta hai (lost update nahi)", async ({ request }) => {
    await apiLogin(request);
    const created = await request.post("/api/pos/drafts", {
      data: { deviceId, orderType: "takeaway" },
    });
    const draft = (await created.json()) as { id: string; rowVersion: number };

    const stale = await request.patch(`/api/pos/drafts/${draft.id}`, {
      data: { expectedVersion: draft.rowVersion + 99, lines: [] },
    });
    expect(stale.status()).toBe(409);
    const conflict = (await stale.json()) as { error: string; serverVersion: number };
    expect(conflict.error).toBe("version_conflict");
    expect(conflict.serverVersion).toBeGreaterThanOrEqual(1);

    await request.delete(`/api/pos/drafts/${draft.id}`);
  });

  test("galat body par 400, na-mojood draft par 404", async ({ request }) => {
    await apiLogin(request);

    const empty = await request.post("/api/pos/drafts", { data: {} });
    expect(empty.status()).toBe(400);

    const notFound = await request.get(`/api/pos/drafts/${uuid()}`);
    expect(notFound.status()).toBe(404);

    const badStatus = await request.post(`/api/pos/drafts/${uuid()}`, { data: { status: "nonsense" } });
    expect(badStatus.status()).toBe(400);
  });

  test("bina session 401 (drafts endpoint khula nahi)", async ({ playwright, baseURL }) => {
    const fresh = await playwright.request.newContext({ baseURL });
    const response = await fresh.get("/api/pos/drafts");
    expect(response.status()).toBe(401);
    const create = await fresh.post("/api/pos/drafts", { data: { deviceId, orderType: "dine_in" } });
    expect(create.status()).toBe(401);
    await fresh.dispose();
  });
});
