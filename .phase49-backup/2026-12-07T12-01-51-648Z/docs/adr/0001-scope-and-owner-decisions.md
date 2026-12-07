# ADR 0001 — Scope, frozen areas and owner decisions (2026-12-05)

Status: accepted · Master prompt: `MASTER-PROMPT-v3.md` (workspace root, saved verbatim)

## Context
Master prompt v3 turns this repo into a client-ready restaurant POS. It fixes the delivery scope
(POS + management core), freezes the web/SaaS surfaces, and left three points for the owner to confirm.

## Decisions
1. **Khata at the POS payment sheet — OMITTED for now.** Owner: "abhi k liye omit kr do baad me banaiynge".
   Consequence: prompt A1 is overridden. POS payment methods stay cash / card slip / JazzCash / Easypaisa /
   bank transfer with reference. `credit_accounts` data model and the admin khata register remain untouched
   and keep working; no POS entry point is built. Reversal requires a new ADR.
2. **Website, QR ordering and the platform console are FROZEN.** No new work there; existing tests must keep
   passing; they must not leak into POS UX (hidden by entitlements, default off for a POS-only tenant).
3. **Local-first packaging is authored here, proven by the owner.** This workspace has no Docker daemon and
   2 GB RAM, so `docker compose up`, LAN HTTPS and the "cable pulled" offline run cannot be executed here.
   We author compose, profiles, scripts and tests; the owner runs them once on the restaurant-class machine
   and returns the output. Every such item is listed under honest limits until that proof arrives.

## Consequences
- Section 5 (calculation spec) and M1 are unaffected by decision 1.
- Frozen areas still accrue gate work (they must not break), but no milestone time is spent extending them.
