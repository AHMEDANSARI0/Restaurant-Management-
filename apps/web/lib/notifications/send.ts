/**
 * Phase 12 — dispatch loop.
 *
 * Pending outbox rows uthata hai, provider se bhejta hai, phir status likhta hai.
 * Ek message fail ho to baqi nahi rukte. Kabhi throw nahi karta.
 */

import { markNotification, pendingNotifications } from "@/lib/notifications/queue";
import { sendNotification, type ProviderEnv } from "@/lib/notifications/providers";

export type DispatchResult = {
  processed: number;
  sent: number;
  failed: number;
  errors: string[];
};

export async function dispatchPending(options?: {
  limit?: number;
  env?: ProviderEnv;
  fetchImpl?: typeof fetch;
}): Promise<DispatchResult> {
  const limit = Math.min(Math.max(options?.limit ?? 20, 1), 100);
  const rows = await pendingNotifications(limit);

  const result: DispatchResult = { processed: 0, sent: 0, failed: 0, errors: [] };

  for (const row of rows) {
    result.processed += 1;

    const outcome = await sendNotification(row.channel, {
      to: row.recipients,
      body: row.body,
      env: options?.env,
      fetchImpl: options?.fetchImpl,
    });

    if (outcome.ok) {
      await markNotification(row.id, "sent", outcome.provider, outcome.ref ?? null, null);
      result.sent += 1;
      continue;
    }

    await markNotification(row.id, "failed", outcome.provider, null, outcome.error ?? "send-failed");
    result.failed += 1;
    if (outcome.error) result.errors.push(`${row.event}: ${outcome.error}`);
  }

  return result;
}
