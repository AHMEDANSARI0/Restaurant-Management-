"use client";

import { useState, useTransition } from "react";
import { useTr } from "@/lib/i18n/client";
import type { MarketingActionResult } from "@/lib/website/marketing";

type Props = {
  slug: string;
  send: (input: {
    slug: string;
    name: string;
    phone: string;
    message: string;
  }) => Promise<MarketingActionResult<{ duplicate: boolean }>>;
};

const ERROR_TEXT: Record<string, string> = {
  name: "Please write your name (at least 2 letters).",
  phone: "Please write a phone number we can call back.",
  too_short: "Your message is a bit short — one line is enough.",
  too_long: "That message is too long — please shorten it.",
  not_found: "This restaurant is not available right now.",
  failed: "Could not send — please try again.",
};

/** Contact form -> owner ke inbox mein. */
export function ContactForm({ slug, send }: Props) {
  const tr = useTr();
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState<"new" | "duplicate" | null>(null);
  const [pending, startTransition] = useTransition();

  function submit() {
    setError(null);
    startTransition(async () => {
      const result = await send({ slug, name, phone, message });
      if (!result.ok) {
        setError(ERROR_TEXT[result.error] ?? ERROR_TEXT.failed);
        return;
      }
      setSent(result.duplicate ? "duplicate" : "new");
      setName("");
      setPhone("");
      setMessage("");
    });
  }

  if (sent) {
    return (
      <p role="status" className="rounded-md border border-emerald-600/40 bg-emerald-50 p-3 text-sm text-emerald-900 dark:bg-emerald-950 dark:text-emerald-100">
        {sent === "duplicate"
          ? tr("We already have this message — the owner will reply soon.")
          : tr("Message sent — the owner will reply soon.")}
      </p>
    );
  }

  return (
    <div className="mt-3 space-y-2">
      <div className="grid gap-2 sm:grid-cols-2">
        <label className="text-sm">
          <span className="text-xs text-muted-foreground">{tr("Your name")}</span>
          <input
            value={name}
            onChange={(event) => setName(event.target.value)}
            maxLength={80}
            autoComplete="name"
            className="mt-1 min-h-[44px] w-full rounded-md border bg-background px-3 text-sm"
          />
        </label>
        <label className="text-sm">
          <span className="text-xs text-muted-foreground">{tr("Phone")}</span>
          <input
            value={phone}
            onChange={(event) => setPhone(event.target.value)}
            maxLength={20}
            inputMode="tel"
            autoComplete="tel"
            className="mt-1 min-h-[44px] w-full rounded-md border bg-background px-3 text-sm"
          />
        </label>
      </div>
      <label className="block text-sm">
        <span className="text-xs text-muted-foreground">{tr("Message")}</span>
        <textarea
          value={message}
          onChange={(event) => setMessage(event.target.value)}
          maxLength={1000}
          rows={3}
          className="mt-1 w-full rounded-md border bg-background px-3 py-2 text-sm"
        />
      </label>

      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}

      <button
        type="button"
        onClick={submit}
        disabled={pending}
        className="min-h-[44px] rounded-md bg-primary px-5 text-sm font-medium text-primary-foreground disabled:opacity-50"
      >
        {pending ? tr("Sending…") : tr("Send message")}
      </button>
    </div>
  );
}
