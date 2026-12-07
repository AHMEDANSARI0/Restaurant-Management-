import { describe, expect, it } from "vitest";
import {
  CORE_MODULES,
  FROZEN_MODULES,
  MODULES,
  enabledModules,
  isModuleCode,
  moduleDefinition,
  modulesForHint,
  resolveModuleState,
} from "@/lib/modules/registry";
import { assertModule, moduleLabel, moduleStateFor, type TenantModules } from "@/lib/modules/access";

function state(enabled: string[]): TenantModules {
  const set = new Set(enabled);
  return {
    overrides: new Map(),
    planModules: new Map(),
    enabled: [...set] as TenantModules["enabled"],
    has: (code) => set.has(code),
  };
}

describe("module registry", () => {
  it("har module ka unique code hai", () => {
    const codes = MODULES.map((m) => m.code);
    expect(new Set(codes).size).toBe(codes.length);
  });

  it("frozen modules exactly wohi hain jo owner ne freeze kiye (website, QR, platform, campaigns, reviews, reservations)", () => {
    expect([...FROZEN_MODULES].sort()).toEqual(
      ["campaigns", "ordering_online", "platform_console", "qr_ordering", "reservations", "reviews", "website_builder"].sort(),
    );
  });

  it("frozen modules default off hain", () => {
    for (const code of FROZEN_MODULES) {
      expect(moduleDefinition(code).defaultEnabled).toBe(false);
      expect(moduleDefinition(code).frozen).toBe(true);
    }
  });

  it("core modules default on hain", () => {
    expect(CORE_MODULES.length).toBeGreaterThanOrEqual(7);
    for (const code of CORE_MODULES) expect(moduleDefinition(code).defaultEnabled).toBe(true);
  });

  it("khata default off hai (owner decision 2026-12-05)", () => {
    expect(moduleDefinition("khata").defaultEnabled).toBe(false);
  });

  it("unknown code reject hota hai", () => {
    expect(isModuleCode("kuch_bhi")).toBe(false);
    expect(isModuleCode("pos_core")).toBe(true);
    expect(() => moduleDefinition("kuch_bhi" as never)).toThrow();
  });

  it("frozen module bhi registry mein mojood hai (delete nahi kiya gaya)", () => {
    for (const code of FROZEN_MODULES) expect(isModuleCode(code)).toBe(true);
  });
});

describe("entitlement resolution", () => {
  it("tenant override plan default ko haraata hai", () => {
    const overrides = new Map([["khata", true]]);
    const plan = new Map([["khata", false]]);
    expect(resolveModuleState("khata", overrides, plan)).toBe(true);
  });

  it("override na ho to plan chalta hai", () => {
    expect(resolveModuleState("deals", new Map(), new Map([["deals", true]]))).toBe(true);
  });

  it("plan bhi na ho to module ka default", () => {
    expect(resolveModuleState("pos_core", new Map(), new Map())).toBe(true);
    expect(resolveModuleState("gift_cards", new Map(), new Map())).toBe(false);
  });

  it("source batata hai faisla kis ne kiya", () => {
    expect(moduleStateFor("khata", new Map([["khata", true]]), new Map()).source).toBe("tenant");
    expect(moduleStateFor("khata", new Map(), new Map([["khata", true]])).source).toBe("plan");
    expect(moduleStateFor("khata", new Map(), new Map()).source).toBe("default");
  });

  it("enabledModules sirf on modules deta hai, frozen kabhi default nahi", () => {
    const enabled = enabledModules(new Map(), new Map());
    expect(enabled).toContain("pos_core");
    expect(enabled).not.toContain("website_builder");
    expect(enabled).not.toContain("khata");
  });
});

describe("module guard", () => {
  it("disabled module par assert throw karta hai", () => {
    const tenant = state(["pos_core"]);
    expect(() => assertModule(tenant, "khata")).toThrow(/module disabled: khata/);
    expect(() => assertModule(tenant, "pos_core")).not.toThrow();
  });

  it("path se module nikalta hai (POS, KDS, shift, tables)", () => {
    expect(modulesForHint("/pos")).toContain("pos_core");
    expect(modulesForHint("/kds")).toContain("kds");
    expect(modulesForHint("/shift")).toContain("shifts");
    expect(modulesForHint("/admin/tables/qr")).toContain("tables");
    expect(modulesForHint("/site/demo")).toContain("ordering_online");
    expect(modulesForHint("/kuch/nahi")).toEqual([]);
  });

  it("urdu label milta hai", () => {
    expect(moduleLabel("pos_core", "en")).toBe("POS");
    expect(moduleLabel("pos_core", "ur")).toBe("کاؤنٹر");
  });
});
