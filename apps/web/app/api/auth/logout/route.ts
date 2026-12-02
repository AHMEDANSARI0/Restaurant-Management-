import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { PIN_SESSION_COOKIE } from "@/lib/session";

export async function POST(): Promise<NextResponse> {
  const cookieStore = await cookies();
  cookieStore.delete(PIN_SESSION_COOKIE);
  cookieStore.delete("device_token");
  return NextResponse.redirect(new URL("/pin", process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3000"), {
    status: 303,
  });
}
