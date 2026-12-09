/**
 * Phase 56 — service worker update ka flow.
 *
 * Masla: nayi version aa jaye to reload zaroori hai — magar **offline din ke
 * beech reload nahi karna**. Warna jo ops queue mein hain unka UI gum ho jata
 * hai aur counter par panic hota hai.
 *
 * Is liye update ka faisla yahan hota hai (pure):
 *   idle → waiting (nayi version mili)
 *   waiting → applying (user ne "ab lagao" kaha, aur koi pending op nahi)
 *   waiting → idle (user ne "baad mein" kaha)
 *   applying → applied (controllerchange)
 */

export type UpdateState = "idle" | "waiting" | "applying" | "applied";

export type UpdateEvent = "found" | "apply" | "dismiss" | "controllerchange" | "reset";

export function nextUpdateState(state: UpdateState, event: UpdateEvent): UpdateState {
  switch (event) {
    case "found":
      return state === "idle" ? "waiting" : state;
    case "apply":
      return state === "waiting" ? "applying" : state;
    case "dismiss":
      return state === "waiting" ? "idle" : state;
    case "controllerchange":
      return state === "applying" || state === "waiting" ? "applied" : state;
    case "reset":
      return "idle";
    default:
      return state;
  }
}

export type PromptDecision = {
  show: boolean;
  blocked: boolean;
  /** Kya wajah se abhi nahi (ui.json key). */
  reason: "offline" | "pending_ops" | "none";
};

/**
 * Reload ka prompt dikhayein? Agar offline hain ya queue mein kaam baqi hai to
 * prompt dikhta hai magar button **band** rehta hai, aur wajah likhi hoti hai.
 */
export function promptDecision(input: {
  state: UpdateState;
  online: boolean;
  pendingOps: number;
}): PromptDecision {
  if (input.state !== "waiting") return { show: false, blocked: false, reason: "none" };
  if (!input.online) return { show: true, blocked: true, reason: "offline" };
  if (input.pendingOps > 0) return { show: true, blocked: true, reason: "pending_ops" };
  return { show: true, blocked: false, reason: "none" };
}

/** Reload ke baad queue waisi hi rehti hai (IndexedDB se aati hai) — ye yaad dilane ke liye. */
export function safeToReload(input: { pendingOps: number; online: boolean }): boolean {
  return input.pendingOps === 0;
}
