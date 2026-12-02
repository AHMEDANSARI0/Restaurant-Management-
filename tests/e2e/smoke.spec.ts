import { test, expect } from "@playwright/test";

test("home page renders app name", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: /Restaurant SaaS/i })).toBeVisible();
});

test("login page renders form", async ({ page }) => {
  await page.goto("/login");
  await expect(page.getByLabel(/Email/i)).toBeVisible();
  await expect(page.getByLabel(/Password/i)).toBeVisible();
});

test("health endpoint returns ok", async ({ request }) => {
  const res = await request.get("/api/health");
  expect(res.ok()).toBeTruthy();
  const body = await res.json();
  expect(body.status).toBe("ok");
});
