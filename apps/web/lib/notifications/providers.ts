/**
 * Phase 12 — delivery providers.
 *
 *   whatsapp → WhatsApp Cloud API (graph.facebook.com)
 *   sms      → generic HTTP SMS gateway (JazzCash/Easypay/Zong jaise local
 *              gateways; bohat se gateways `GET url?api_key&to&message` chalate hain)
 *   log      → credentials na hon to message sirf outbox mein rehta hai
 *
 * Har provider ka contract: `{ ok, provider, ref?, error? }`. Koi exception
 * throw nahi karta — dispatch loop ko hamesha jawab milta hai.
 */

export type ProviderEnv = {
  WHATSAPP_TOKEN?: string;
  WHATSAPP_PHONE_NUMBER_ID?: string;
  WHATSAPP_API_VERSION?: string;
  SMS_API_URL?: string;
  SMS_API_KEY?: string;
  SMS_SENDER?: string;
};

export type SendResult = {
  ok: boolean;
  provider: "whatsapp" | "sms" | "log";
  ref?: string;
  error?: string;
};

export type SendInput = {
  to: string[];
  body: string;
  fetchImpl?: typeof fetch;
  env?: ProviderEnv;
};

function envOf(input?: ProviderEnv): ProviderEnv {
  return input ?? (process.env as ProviderEnv);
}

export function whatsappConfigured(env?: ProviderEnv): boolean {
  const source = envOf(env);
  return Boolean(source.WHATSAPP_TOKEN?.trim() && source.WHATSAPP_PHONE_NUMBER_ID?.trim());
}

export function smsConfigured(env?: ProviderEnv): boolean {
  const source = envOf(env);
  return Boolean(source.SMS_API_URL?.trim() && source.SMS_API_KEY?.trim());
}

export async function sendWhatsApp(input: SendInput): Promise<SendResult> {
  const source = envOf(input.env);
  if (!whatsappConfigured(source)) {
    return { ok: false, provider: "log", error: "whatsapp-not-configured" };
  }
  if (input.to.length === 0) return { ok: false, provider: "whatsapp", error: "no-recipients" };

  const version = source.WHATSAPP_API_VERSION?.trim() || "v21.0";
  const url = `https://graph.facebook.com/${version}/${source.WHATSAPP_PHONE_NUMBER_ID}/messages`;
  const doFetch = input.fetchImpl ?? fetch;

  const refs: string[] = [];
  let lastError: string | undefined;

  for (const to of input.to) {
    try {
      const response = await doFetch(url, {
        method: "POST",
        headers: {
          authorization: `Bearer ${source.WHATSAPP_TOKEN}`,
          "content-type": "application/json",
        },
        body: JSON.stringify({
          messaging_product: "whatsapp",
          to,
          type: "text",
          text: { preview_url: false, body: input.body.slice(0, 4000) },
        }),
      });

      const payload = (await response.json().catch(() => ({}))) as {
        messages?: Array<{ id?: string }>;
        error?: { message?: string; code?: number };
      };

      if (!response.ok || payload.error) {
        lastError = payload.error?.message ?? `http-${response.status}`;
        continue;
      }

      const id = payload.messages?.[0]?.id;
      if (id) refs.push(id);
    } catch (error) {
      lastError = error instanceof Error ? error.message : "network-error";
    }
  }

  if (refs.length === 0) {
    return { ok: false, provider: "whatsapp", error: lastError ?? "send-failed" };
  }

  return { ok: true, provider: "whatsapp", ref: refs.join(",") };
}

export async function sendSms(input: SendInput): Promise<SendResult> {
  const source = envOf(input.env);
  if (!smsConfigured(source)) {
    return { ok: false, provider: "log", error: "sms-not-configured" };
  }
  if (input.to.length === 0) return { ok: false, provider: "sms", error: "no-recipients" };

  const doFetch = input.fetchImpl ?? fetch;
  const base = source.SMS_API_URL!.trim();
  const refs: string[] = [];
  let lastError: string | undefined;

  for (const to of input.to) {
    try {
      const url = new URL(base);
      url.searchParams.set("api_key", source.SMS_API_KEY!.trim());
      url.searchParams.set("to", to);
      url.searchParams.set("message", input.body.slice(0, 1000));
      if (source.SMS_SENDER?.trim()) url.searchParams.set("sender", source.SMS_SENDER.trim());

      const response = await doFetch(url.toString(), { method: "GET" });
      const text = await response.text().catch(() => "");

      // Gateways alag jawab dete hain — 2xx + "error" lafz na ho to kaamyaab
      if (!response.ok || /"?(error|failed|invalid)"?/i.test(text)) {
        lastError = text.slice(0, 200) || `http-${response.status}`;
        continue;
      }

      refs.push(`${to}:${text.slice(0, 40)}`);
    } catch (error) {
      lastError = error instanceof Error ? error.message : "network-error";
    }
  }

  if (refs.length === 0) {
    return { ok: false, provider: "sms", error: lastError ?? "send-failed" };
  }

  return { ok: true, provider: "sms", ref: refs.join(",").slice(0, 200) };
}

/**
 * Channel ke hisaab se provider chunte hain. Credentials na hon to `log`
 * provider chalta hai: message outbox mein 'sent (log)' ban jata hai — demo
 * aur local testing ke liye, bahar kuch nahi jata.
 */
export async function sendNotification(
  channel: "whatsapp" | "sms",
  input: SendInput,
): Promise<SendResult> {
  if (channel === "whatsapp") {
    if (!whatsappConfigured(input.env)) {
      return { ok: true, provider: "log", ref: "dev-log" };
    }
    return sendWhatsApp(input);
  }

  if (!smsConfigured(input.env)) {
    return { ok: true, provider: "log", ref: "dev-log" };
  }
  return sendSms(input);
}

/** UI ke liye: kaun sa channel live hai. */
export function channelStatus(env?: ProviderEnv): {
  whatsapp: boolean;
  sms: boolean;
} {
  return { whatsapp: whatsappConfigured(env), sms: smsConfigured(env) };
}
