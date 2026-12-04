import { SignJWT, jwtVerify } from "jose";
import { getEnv } from "@/lib/env";

/**
 * Phase 46.5 — QR table ka **signed token** (pack W3 ka literal spec).
 *
 * Payload: tenant + branch + table. Har request par signature verify hoti hai,
 * is liye kisi doosre tenant/table ka token bana kar data nahi dekha ja sakta.
 * `/m/<branch>` purane cards band ho gaye — naya print `/admin/qr` se.
 */

export const TABLE_TOKEN_AUDIENCE = "qr-table";
export const TABLE_TOKEN_TTL_SECONDS = 8 * 60 * 60;

export type TableTokenPayload = {
  tenantId: string;
  branchId: string;
  tableId: string;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function tableTokenProblem(payload: Partial<TableTokenPayload>): string | null {
  if (!payload.tenantId || !UUID.test(payload.tenantId)) return "tenant";
  if (!payload.branchId || !UUID.test(payload.branchId)) return "branch";
  if (!payload.tableId || !UUID.test(payload.tableId)) return "table";
  return null;
}

function secret(): Uint8Array {
  const env = getEnv();
  return new TextEncoder().encode(env.QR_TOKEN_SECRET || env.SESSION_SECRET);
}

export async function signTableToken(payload: TableTokenPayload): Promise<string> {
  const problem = tableTokenProblem(payload);
  if (problem) throw new Error(`table token: ${problem}`);

  return new SignJWT({ t: payload.tenantId, b: payload.branchId, tb: payload.tableId })
    .setProtectedHeader({ alg: "HS256" })
    .setAudience(TABLE_TOKEN_AUDIENCE)
    .setIssuedAt()
    .setExpirationTime(`${TABLE_TOKEN_TTL_SECONDS}s`)
    .sign(secret());
}

/** Ghalat/expired token par `null` — caller friendly error dikhata hai. */
export async function verifyTableToken(token: string): Promise<TableTokenPayload | null> {
  const clean = (token ?? "").trim();
  if (clean.length < 20 || clean.length > 800) return null;
  if (!/^[A-Za-z0-9._-]+$/.test(clean)) return null;

  try {
    const { payload } = await jwtVerify(clean, secret(), { audience: TABLE_TOKEN_AUDIENCE });
    const parsed: TableTokenPayload = {
      tenantId: String(payload.t ?? ""),
      branchId: String(payload.b ?? ""),
      tableId: String(payload.tb ?? ""),
    };

    return tableTokenProblem(parsed) ? null : parsed;
  } catch {
    return null;
  }
}
