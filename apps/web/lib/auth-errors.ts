export type AuthErrorCode =
  | "invalid"
  | "rate-limited"
  | "locked"
  | "unknown-tenant"
  | "session-required";

const MESSAGES: Record<AuthErrorCode, string> = {
  invalid: "invalidCredentials",
  "rate-limited": "rateLimited",
  locked: "locked",
  "unknown-tenant": "unknownTenant",
  "session-required": "sessionRequired",
};

export function authErrorKey(code: string | undefined): string | null {
  if (!code) return null;
  return MESSAGES[code as AuthErrorCode] ?? "invalidCredentials";
}
