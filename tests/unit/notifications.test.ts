import { describe, expect, it, vi } from "vitest";
import {
  dedupeKey,
  renderTemplate,
  templatePlaceholders,
  TEMPLATES,
} from "../../apps/web/lib/notifications/templates";
import {
  digitsOnly,
  formatPhone,
  parseRecipients,
  toE164,
  toLocal,
} from "../../apps/web/lib/notifications/phone";
import {
  channelStatus,
  sendNotification,
  sendSms,
  sendWhatsApp,
  smsConfigured,
  whatsappConfigured,
} from "../../apps/web/lib/notifications/providers";
import { validPhoneList } from "../../apps/web/lib/notifications/events";

describe("templates", () => {
  it("renders English with variables", () => {
    const text = renderTemplate("order_created", "en", {
      order_number: 42,
      branch: "Main Branch",
      order_type: "takeaway",
      items: "2× Biryani",
      total: "Rs 1,250.00",
    });

    expect(text).toContain("#42");
    expect(text).toContain("Main Branch");
    expect(text).toContain("Rs 1,250.00");
    expect(text).not.toContain("{");
  });

  it("renders Urdu script for ur", () => {
    const text = renderTemplate("order_ready", "ur", { order_number: 7, branch: "گلشن" });
    expect(/[\u0600-\u06FF]/.test(text)).toBe(true);
    expect(text).toContain("#7");
  });

  it("drops placeholders that have no value", () => {
    const text = renderTemplate("order_ready", "en", { order_number: 9 });
    expect(text).toContain("#9");
    expect(text).not.toContain("{branch}");
    expect(text.trim()).toBe("Order #9 is ready —");
  });

  it("has every event in both languages", () => {
    for (const event of Object.keys(TEMPLATES) as Array<keyof typeof TEMPLATES>) {
      expect(TEMPLATES[event].en.length).toBeGreaterThan(3);
      expect(TEMPLATES[event].ur.length).toBeGreaterThan(3);
      // daily_summary ({summary}) aur campaign ({message}) ka text bahar se aata hai,
      // baqi sab templates ka Urdu version Urdu script mein hona chahiye
      if (event !== "daily_summary" && event !== "campaign") {
        expect(/[\u0600-\u06FF]/.test(TEMPLATES[event].ur)).toBe(true);
      }
    }
  });

  it("lists the placeholders of a template", () => {
    expect(templatePlaceholders("order_created").sort()).toEqual(
      ["branch", "items", "order_number", "order_type", "total"].sort(),
    );
  });

  it("builds stable dedupe keys", () => {
    expect(dedupeKey("order_created", ["tenant", "order-1"])).toBe("order_created:tenant:order-1");
    expect(dedupeKey("low_stock", ["t", "b", "2026-12-01"])).toBe("low_stock:t:b:2026-12-01");
  });
});

describe("phone helpers", () => {
  it("strips formatting", () => {
    expect(digitsOnly("0300-123 4567")).toBe("03001234567");
  });

  it("converts local numbers to E.164", () => {
    expect(toE164("03001234567")).toBe("923001234567");
    expect(toE164("+92 300 1234567")).toBe("923001234567");
    expect(toE164("00923001234567")).toBe("923001234567");
  });

  it("rejects short or junk numbers", () => {
    expect(toE164("123")).toBeNull();
    expect(toE164("abc")).toBeNull();
    expect(toE164("")).toBeNull();
  });

  it("converts back to local format", () => {
    expect(toLocal("923001234567")).toBe("03001234567");
    expect(formatPhone("923001234567")).toBe("0300 1234567");
  });

  it("parses a comma separated list, de-duplicated", () => {
    const list = parseRecipients("03001234567, 0300 1234567; +923007654321\n");
    expect(list).toEqual(["923001234567", "923007654321"]);
  });

  it("returns an empty list for empty input", () => {
    expect(parseRecipients(null)).toEqual([]);
    expect(parseRecipients("   ")).toEqual([]);
  });

  it("validates a settings phone list", () => {
    expect(validPhoneList("03001234567, 03007654321")).toBe(true);
    expect(validPhoneList("03001234567, abc")).toBe(false);
  });
});

describe("providers", () => {
  it("reports credentials state", () => {
    expect(whatsappConfigured({})).toBe(false);
    expect(whatsappConfigured({ WHATSAPP_TOKEN: "t", WHATSAPP_PHONE_NUMBER_ID: "1" })).toBe(true);
    expect(smsConfigured({ SMS_API_URL: "https://x", SMS_API_KEY: "k" })).toBe(true);
    expect(channelStatus({})).toEqual({ whatsapp: false, sms: false });
  });

  it("falls back to the log provider without credentials", async () => {
    const result = await sendNotification("whatsapp", { to: ["923001234567"], body: "hi", env: {} });
    expect(result.ok).toBe(true);
    expect(result.provider).toBe("log");
  });

  it("posts to the WhatsApp Cloud API and keeps the message id", async () => {
    const fetchImpl = vi.fn(async () =>
      new Response(JSON.stringify({ messages: [{ id: "wamid.ABC" }] }), { status: 200 }),
    ) as unknown as typeof fetch;

    const result = await sendWhatsApp({
      to: ["923001234567"],
      body: "hello",
      fetchImpl,
      env: { WHATSAPP_TOKEN: "token", WHATSAPP_PHONE_NUMBER_ID: "1234", WHATSAPP_API_VERSION: "v21.0" },
    });

    expect(result.ok).toBe(true);
    expect(result.provider).toBe("whatsapp");
    expect(result.ref).toBe("wamid.ABC");

    const call = (fetchImpl as unknown as ReturnType<typeof vi.fn>).mock.calls[0];
    expect(call[0]).toContain("graph.facebook.com/v21.0/1234/messages");
    const body = JSON.parse(call[1].body as string);
    expect(body.to).toBe("923001234567");
    expect(body.text.body).toBe("hello");
  });

  it("surfaces WhatsApp API errors", async () => {
    const fetchImpl = vi.fn(async () =>
      new Response(JSON.stringify({ error: { message: "invalid number" } }), { status: 400 }),
    ) as unknown as typeof fetch;

    const result = await sendWhatsApp({
      to: ["923001234567"],
      body: "hello",
      fetchImpl,
      env: { WHATSAPP_TOKEN: "token", WHATSAPP_PHONE_NUMBER_ID: "1234" },
    });

    expect(result.ok).toBe(false);
    expect(result.error).toContain("invalid number");
  });

  it("never throws on a network failure", async () => {
    const fetchImpl = vi.fn(async () => {
      throw new Error("ECONNRESET");
    }) as unknown as typeof fetch;

    const result = await sendWhatsApp({
      to: ["923001234567"],
      body: "hello",
      fetchImpl,
      env: { WHATSAPP_TOKEN: "token", WHATSAPP_PHONE_NUMBER_ID: "1234" },
    });

    expect(result.ok).toBe(false);
    expect(result.error).toBe("ECONNRESET");
  });

  it("calls the SMS gateway with api_key, to and message", async () => {
    const fetchImpl = vi.fn(async () => new Response("OK: queued 1", { status: 200 })) as unknown as typeof fetch;

    const result = await sendSms({
      to: ["923001234567"],
      body: "test sms",
      fetchImpl,
      env: { SMS_API_URL: "https://gateway.example/send", SMS_API_KEY: "secret", SMS_SENDER: "SHOP" },
    });

    expect(result.ok).toBe(true);
    const url = String((fetchImpl as unknown as ReturnType<typeof vi.fn>).mock.calls[0][0]);
    expect(url).toContain("api_key=secret");
    expect(url).toContain("to=923001234567");
    expect(url).toContain("sender=SHOP");
    expect(new URL(url).searchParams.get("message")).toBe("test sms");
  });

  it("marks gateway text containing 'error' as failed", async () => {
    const fetchImpl = vi.fn(async () => new Response("ERROR: invalid key", { status: 200 })) as unknown as typeof fetch;

    const result = await sendSms({
      to: ["923001234567"],
      body: "test",
      fetchImpl,
      env: { SMS_API_URL: "https://gateway.example/send", SMS_API_KEY: "bad" },
    });

    expect(result.ok).toBe(false);
  });

  it("refuses to send without recipients", async () => {
    const result = await sendWhatsApp({
      to: [],
      body: "hello",
      env: { WHATSAPP_TOKEN: "t", WHATSAPP_PHONE_NUMBER_ID: "1" },
    });
    expect(result.ok).toBe(false);
    expect(result.error).toBe("no-recipients");
  });
});
