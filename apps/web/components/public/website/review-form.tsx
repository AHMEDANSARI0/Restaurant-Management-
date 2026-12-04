"use client";

import { useState, useTransition } from "react";
import { useTr } from "@/lib/i18n/client";
import type { MarketingActionResult, SiteMenuItem } from "@/lib/website/marketing";

type Props = {
  slug: string;
  orderToken: string;
  items: Pick<SiteMenuItem, "id" | "name">[];
  send: (input: {
    slug: string;
    orderToken: string;
    itemId: string;
    rating: number;
    body?: string;
    customerName?: string;
  }) => Promise<MarketingActionResult<{ status: "pending" }>>;
};

const ERROR_TEXT: Record<string, string> = {
  rating: "Please pick 1 to 5.",
  token: "This review link is not valid — open it from your order receipt.",
  item: "Please pick the dish you ordered.",
  not_finished: "You can review once the order is served.",
  not_in_order: "That dish was not part of this order.",
  too_long: "Please keep the review short (under 600 letters).",
  not_found: "This restaurant is not available right now.",
  failed: "Could not save — please try again.",
};

/** Order receipt se aaya guest: sirf apni order ki dish par review de sakta hai. */
export function ReviewForm({ slug, orderToken, items, send }: Props) {
  const tr = useTr();
  const [itemId, setItemId] = useState(items[0]?.id ?? "");
  const [rating, setRating] = useState(0);
  const [body, setBody] = useState("");
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [pending, startTransition] = useTransition();

  function submit() {
    if (rating < 1) {
      setError(ERROR_TEXT.rating);
      return;
    }
    setError(null);
    startTransition(async () => {
      const result = await send({ slug, orderToken, itemId, rating, body, customerName: name });
      if (!result.ok) {
        setError(ERROR_TEXT[result.error] ?? ERROR_TEXT.failed);
        return;
      }
      setDone(true);
    });
  }

  if (done) {
    return (
      <p role="status" className="rounded-md border border-emerald-600/40 bg-emerald-50 p-3 text-sm text-emerald-900 dark:bg-emerald-950 dark:text-emerald-100">
        {tr("Thank you — your review appears once the owner approves it.")}
      </p>
    );
  }

  return (
    <div className="mt-3 space-y-2">
      <label className="block text-sm">
        <span className="text-xs text-muted-foreground">{tr("Which dish?")}</span>
        <select
          value={itemId}
          onChange={(event) => setItemId(event.target.value)}
          className="mt-1 min-h-[44px] w-full rounded-md border bg-background px-3 text-sm"
        >
          {items.map((item) => (
            <option key={item.id} value={item.id}>
              {item.name}
            </option>
          ))}
        </select>
      </label>

      <fieldset className="text-sm">
        <legend className="text-xs text-muted-foreground">{tr("Rating")}</legend>
        <div className="mt-1 flex gap-1.5">
          {[1, 2, 3, 4, 5].map((value) => (
            <button
              key={value}
              type="button"
              onClick={() => setRating(value)}
              aria-pressed={rating === value}
              className={
                rating >= value
                  ? "min-h-[44px] min-w-[44px] rounded-md border border-primary bg-primary px-3 text-sm font-medium text-primary-foreground"
                  : "min-h-[44px] min-w-[44px] rounded-md border px-3 text-sm text-muted-foreground"
              }
            >
              {value}
            </button>
          ))}
        </div>
      </fieldset>

      <label className="block text-sm">
        <span className="text-xs text-muted-foreground">{tr("Your review")}</span>
        <textarea
          value={body}
          onChange={(event) => setBody(event.target.value)}
          maxLength={600}
          rows={3}
          className="mt-1 w-full rounded-md border bg-background px-3 py-2 text-sm"
        />
      </label>

      <label className="block text-sm">
        <span className="text-xs text-muted-foreground">{tr("Your name (optional)")}</span>
        <input
          value={name}
          onChange={(event) => setName(event.target.value)}
          maxLength={60}
          className="mt-1 min-h-[44px] w-full rounded-md border bg-background px-3 text-sm"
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
        disabled={pending || items.length === 0}
        className="min-h-[44px] rounded-md bg-primary px-5 text-sm font-medium text-primary-foreground disabled:opacity-50"
      >
        {pending ? tr("Saving…") : tr("Send review")}
      </button>
    </div>
  );
}
