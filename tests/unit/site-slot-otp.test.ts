import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(__dirname, "../..");
const SQL = fs.readFileSync(path.join(ROOT, "supabase/migrations/0050_site_slot_otp.sql"), "utf8");
const SUITE = fs.readFileSync(path.join(ROOT, "tests/security/site_slot_otp.sql"), "utf8");
const COMBINE = fs.readFileSync(path.join(ROOT, "scripts/combine-migrations.mjs"), "utf8");
const ROUTE = fs.readFileSync(path.join(ROOT, "apps/web/app/api/site/otp/route.ts"), "utf8");
const CHECKOUT = fs.readFileSync(path.join(ROOT, "apps/web/components/public/website/site-checkout.tsx"), "utf8");
const PAGE = fs.readFileSync(path.join(ROOT, "apps/web/app/(public)/site/[slug]/order/page.tsx"), "utf8");
const ACTIONS = fs.readFileSync(path.join(ROOT, "apps/web/app/(public)/site/[slug]/order/actions.ts"), "utf8");
const DONE = fs.readFileSync(path.join(ROOT, "apps/web/app/(public)/site/[slug]/order/[token]/page.tsx"), "utf8");
const KDS = fs.readFileSync(path.join(ROOT, "apps/web/lib/kds/data.ts"), "utf8");
const KDS_BOARD = fs.readFileSync(path.join(ROOT, "apps/web/components/kds/kds-board.tsx"), "utf8");
const SERVER = fs.readFileSync(path.join(ROOT, "apps/web/lib/website/cart-server.ts"), "utf8");
const ORDERING = fs.readFileSync(path.join(ROOT, "apps/web/lib/website/ordering.ts"), "utf8");
const UI = JSON.parse(fs.readFileSync(path.join(ROOT, "apps/web/messages/ui.json"), "utf8")) as Record<
  string,
  { en: string; ur: string }
>;

describe("48.6 migration", () => {
  it("site_place_order slot leta hai aur purane slot check se guzarta hai", () => {
    expect(SQL).toContain("create or replace function public.site_place_order(p jsonb)");
    expect(SQL).toContain("public.public_order_slot_check(");
    expect(SQL).toContain("requested_for = v_slot");
  });

  it("OTP khud DB mein check hota hai (UI bypass bhi band)", () => {
    expect(SQL).toContain("v_threshold := coalesce(v_settings.otp_threshold_minor, 500000)");
    expect(SQL).toContain("otp is required for this amount");
    expect(SQL).toContain("otp code is wrong");
    expect(SQL).toContain("otp code already used");
    expect(SQL).toContain("otp was issued for another number");
    expect(SQL).toMatch(/update public\.order_otp set attempts = attempts \+ 1 where id = v_challenge/);
  });

  it("OTP threshold se neeche koi rukawat nahi", () => {
    expect(SQL).toContain("if v_threshold > 0 and v_total >= v_threshold then");
  });

  it("public_order_status ab slot bhi deta hai", () => {
    expect(SQL).toContain("'requested_for', o.requested_for");
  });

  it("combine script mein 0050 shamil hai", () => {
    expect(COMBINE).toContain("0050_site_slot_otp.sql");
  });
});

describe("48.6 SQL suite", () => {
  it("maazi/bohat aage slot, otp required, ghalat code, reuse aur threshold sab test karti hai", () => {
    expect(SUITE).toContain("maazi ka slot qabool ho gaya");
    expect(SUITE).toContain("20 din baad ka slot qabool ho gaya");
    expect(SUITE).toContain("ka order bina OTP chala gaya");
    expect(SUITE).toContain("ghalat OTP code se order ban gaya");
    expect(SUITE).toContain("doosre number ke hash par order ban gaya");
    expect(SUITE).toContain("aik hi OTP code do dafa chala");
    expect(SUITE).toContain("chhota order ghalat");
  });
});

describe("48.6 server + API", () => {
  it("slots aur threshold loaders mojood hain", () => {
    expect(SERVER).toContain("export async function loadSiteSlots");
    expect(SERVER).toContain("export async function loadOtpThreshold");
    expect(SERVER).toContain("requestedFor");
  });

  it("otp route rate-limited hai aur challenge issue karta hai", () => {
    expect(ROUTE).toContain("rateLimit");
    expect(ROUTE).toContain("requestOrderOtp");
    expect(ROUTE).toContain("challengeId");
    expect(ROUTE).toContain("too_many");
  });

  it("action phone hash ke saath OTP DB ko bhejta hai", () => {
    expect(ACTIONS).toContain('otp_challenge_id: otpChallengeId || null');
    expect(ACTIONS).toContain("phoneHash(phone)");
    expect(ACTIONS).toContain("error=otp_wrong");
    expect(ACTIONS).toContain("error=slot_past");
  });

  it("ordering lib ka purana OTP system reuse hua (naya engine nahi)", () => {
    expect(ORDERING).toContain("export async function requestOrderOtp");
    expect(SERVER).toContain('import("@/lib/website/ordering")');
  });
});

describe("48.6 UI wiring", () => {
  it("checkout par slot chunne ka option hai", () => {
    expect(CHECKOUT).toContain("labels.when");
    expect(CHECKOUT).toContain("labels.asap");
    expect(CHECKOUT).toContain('name="requestedFor"');
    expect(PAGE).toContain("loadSiteSlots");
  });

  it("threshold se ooper OTP box aata hai aur submit rukta hai", () => {
    expect(CHECKOUT).toContain("otpRequired");
    expect(CHECKOUT).toContain("otpBlocking");
    expect(CHECKOUT).toContain('fetch("/api/site/otp"');
    expect(CHECKOUT).toContain('name="otpChallengeId"');
    expect(CHECKOUT).toContain("disabled={belowMinimum || otpBlocking}");
  });

  it("confirmation page chuna hua waqt dikhata hai", () => {
    expect(DONE).toContain("order.requestedFor");
    expect(DONE).toContain("Aap ne ye waqt chuna tha");
  });

  it("kitchen board par chuna hua waqt nazar aata hai", () => {
    expect(KDS).toContain("requested_for");
    expect(KDS).toContain("requestedFor: order.requested_for");
    expect(KDS_BOARD).toContain("ticket.requestedFor");
    expect(KDS_BOARD).toContain("Chaha gaya waqt");
  });

  it("page threshold load karta hai", () => {
    expect(PAGE).toContain("loadOtpThreshold");
    expect(PAGE).toContain("otpThresholdMinor={otpThresholdMinor}");
  });
});

describe("48.6 wording (en/ur)", () => {
  it("naye strings dono zubanon mein hain", () => {
    for (const key of [
      "Kab chahiye",
      "Jitni jaldi ho jaye",
      "Is raqam par code lazmi hai",
      "Code bhejein",
      "Code bhej diya — phone dekhein.",
      "Aap ne ye waqt chuna tha",
      "Chaha gaya waqt",
      "Code ghalat hai — dobara dekhein.",
      "Jo waqt chuna tha woh guzar gaya — naya waqt chunein.",
    ]) {
      expect(UI[key]?.en, key).toBeTruthy();
      expect(UI[key]?.ur, key).toBeTruthy();
    }
  });

  it("degraded halat saaf batati hai (jhoot nahi ke code gaya)", () => {
    const key =
      "Code ka raasta abhi kaam nahi kar raha — order restaurant ki manzoori par jayega, code ke baghair.";
    expect(UI[key]?.en).toContain("without a code");
    expect(UI[key]?.ur.length).toBeGreaterThan(10);
  });
});
