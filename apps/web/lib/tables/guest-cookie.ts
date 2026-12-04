export const GUEST_COOKIE = "guest_session";
export const DEVICE_COOKIE = "guest_device";
export const GUEST_COOKIE_OPTIONS = {
  httpOnly: true,
  sameSite: "lax" as const,
  secure: process.env.NODE_ENV === "production",
  path: "/",
};
