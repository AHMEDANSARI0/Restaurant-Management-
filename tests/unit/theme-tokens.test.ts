import { describe, it, expect } from "vitest";
import {
  classicTheme,
  modernTheme,
  themeToCssVariables,
  validateTokens,
} from "@restaurant/theme-tokens";

describe("theme tokens", () => {
  it("generates CSS variables for every token", () => {
    const vars = themeToCssVariables(classicTheme);
    expect(vars["--primary"]).toBe(classicTheme.colors.primary);
    expect(vars["--background"]).toBe(classicTheme.colors.background);
    expect(vars["--radius"]).toBe(classicTheme.radius);
    expect(vars["--font-sans"]).toBe(classicTheme.fontSans);
    expect(Object.keys(vars)).toHaveLength(19);
  });

  it("classic and modern themes differ", () => {
    expect(classicTheme.colors.primary).not.toBe(modernTheme.colors.primary);
    expect(classicTheme.colors.background).not.toBe(modernTheme.colors.background);
  });

  it("validates tokens and rejects invalid input", () => {
    expect(() => validateTokens(classicTheme)).not.toThrow();
    expect(() => validateTokens({ colors: {} })).toThrow();
    expect(() => validateTokens(null)).toThrow();
  });
});
