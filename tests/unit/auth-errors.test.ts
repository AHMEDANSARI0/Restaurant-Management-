import { describe, it, expect } from "vitest";
import { authErrorKey } from "../../apps/web/lib/auth-errors";

describe("authErrorKey", () => {
  it("maps known codes to translation keys", () => {
    expect(authErrorKey("invalid")).toBe("invalidCredentials");
    expect(authErrorKey("rate-limited")).toBe("rateLimited");
    expect(authErrorKey("locked")).toBe("locked");
    expect(authErrorKey("unknown-tenant")).toBe("unknownTenant");
  });

  it("returns null when no code is present", () => {
    expect(authErrorKey(undefined)).toBeNull();
    expect(authErrorKey("")).toBeNull();
  });

  it("never leaks raw codes to the UI", () => {
    expect(authErrorKey("some-internal-detail")).toBe("invalidCredentials");
  });
});
