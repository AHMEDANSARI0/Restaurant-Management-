import { describe, it, expect } from "vitest";
import { resolveTenantSlug } from "../../apps/web/lib/tenant-slug";

describe("resolveTenantSlug", () => {
  it("extracts the tenant from a production subdomain", () => {
    expect(resolveTenantSlug("demo.restaurants.app")).toBe("demo");
    expect(resolveTenantSlug("alsham.restaurants.app:443")).toBe("alsham");
  });

  it("ignores bare apex domains", () => {
    expect(resolveTenantSlug("restaurants.app")).toBeNull();
  });

  it("ignores platform preview hosts", () => {
    expect(resolveTenantSlug("restaurant-saas-abc123.vercel.app")).toBeNull();
  });

  it("supports .localhost subdomains for local development", () => {
    expect(resolveTenantSlug("demo.localhost:3000")).toBe("demo");
  });

  it("falls back to the dev tenant slug on localhost only", () => {
    expect(resolveTenantSlug("localhost:3000", "demo")).toBe("demo");
    expect(resolveTenantSlug("127.0.0.1:3000", "test-b")).toBe("test-b");
    expect(resolveTenantSlug("restaurants.app", "demo")).toBeNull();
  });

  it("returns null when localhost has no dev slug configured", () => {
    expect(resolveTenantSlug("localhost:3000")).toBeNull();
    expect(resolveTenantSlug("", "demo")).toBeNull();
  });

  it("is case insensitive", () => {
    expect(resolveTenantSlug("DEMO.Restaurants.App")).toBe("demo");
  });
});
