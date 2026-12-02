import { SignJWT, jwtVerify } from "jose";
import { getEnv } from "@/lib/env";

export const PIN_SESSION_COOKIE = "pos_session";

export interface PinSession {
  profileId: string;
  tenantId: string;
  branchId: string | null;
  role: string;
  deviceId: string;
  lastActivity: number;
}

function secret(): Uint8Array {
  return new TextEncoder().encode(getEnv().SESSION_SECRET);
}

export async function signPinSession(session: PinSession): Promise<string> {
  return new SignJWT({ ...session })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime("12h")
    .sign(secret());
}

export async function verifyPinSession(token: string): Promise<PinSession | null> {
  try {
    const { payload } = await jwtVerify(token, secret());
    return payload as unknown as PinSession;
  } catch {
    return null;
  }
}

export function isIdleExpired(session: PinSession, idleMinutes: number): boolean {
  const idleMs = idleMinutes * 60 * 1000;
  return Date.now() - session.lastActivity > idleMs;
}
