import { describe, it, expect } from "vitest";
import {
  SETTING_REGISTRY,
  getSettingDefinition,
  validateSettingValue,
  nextVersion,
  publishedVersion,
  draftVersion,
  resolveSettingValue,
  type SettingVersion,
} from "@restaurant/settings-engine";

function v(version: number, status: "draft" | "published", value: unknown): SettingVersion {
  return {
    id: `v${version}`,
    tenantId: "t1",
    scope: "tenant",
    scopeId: "",
    key: "currency",
    version,
    value,
    status,
    createdBy: null,
    publishedAt: null,
    createdAt: "",
  };
}

describe("settings engine", () => {
  it("registry has unique keys with defaults", () => {
    const keys = SETTING_REGISTRY.map((d) => d.key);
    expect(new Set(keys).size).toBe(keys.length);
    for (const def of SETTING_REGISTRY) {
      expect(() => def.schema.parse(def.defaultValue)).not.toThrow();
    }
  });

  it("validates values per key", () => {
    expect(validateSettingValue("currency", "PKR")).toBe("PKR");
    expect(() => validateSettingValue("currency", "pk")).toThrow();
    expect(validateSettingValue("pos_idle_timeout_minutes", 30)).toBe(30);
    expect(() => validateSettingValue("pos_idle_timeout_minutes", 0)).toThrow();
    expect(() => validateSettingValue("unknown_key", 1)).toThrow();
  });

  it("computes next version", () => {
    expect(nextVersion([])).toBe(1);
    expect(nextVersion([v(1, "published", "PKR"), v(3, "draft", "USD")])).toBe(4);
  });

  it("finds published and draft versions", () => {
    const versions = [v(1, "published", "PKR"), v(2, "draft", "USD"), v(3, "published", "EUR")];
    expect(publishedVersion(versions)?.version).toBe(3);
    expect(draftVersion(versions)?.version).toBe(2);
  });

  it("resolves value with fallback", () => {
    expect(resolveSettingValue([], "PKR")).toBe("PKR");
    expect(resolveSettingValue([v(1, "published", "EUR")], "PKR")).toBe("EUR");
    expect(resolveSettingValue([v(1, "draft", "EUR")], "PKR")).toBe("PKR");
  });

  it("looks up definitions", () => {
    expect(getSettingDefinition("currency")?.scope).toBe("tenant");
    expect(getSettingDefinition("business_day_cutoff")?.scope).toBe("branch");
    expect(getSettingDefinition("nope")).toBeUndefined();
  });
});
