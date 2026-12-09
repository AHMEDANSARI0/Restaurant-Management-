"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useTr } from "@/lib/i18n/client";
import { Icon } from "@/components/icons";
import { maskName } from "@/lib/security/mask";

/**
 * Phase 57 — lock screen.
 *
 * Yahan do raaste hain:
 *   1. Wohi banda PIN daal kar wapas andar aaye (auto-lock ke baad).
 *   2. Doosra staff member apna naam chun kar apna PIN daale (quick switch) —
 *      pehle wale ka session band, naya usi takht par. Is se audit mein hamesha
 *      wohi naam jata hai jo asal mein bikri kar raha hai.
 *
 * Digits screen par bare hain (touch device) aur keyboard bhi chalta hai — POS
 * par dono hoti hain. PIN kabhi URL/history mein nahi jata: sirf POST body mein.
 */

export type LockStaff = {
  id: string;
  name: string;
  role: string;
  /** Kya ye usi device par pehle se andar hai? */
  current: boolean;
};

type Props = {
  staff: LockStaff[];
  currentProfileId: string;
  next: string;
  reason: string | null;
  idleMinutes: number;
};

export function LockScreen({ staff, currentProfileId, next, reason, idleMinutes }: Props) {
  const tr = useTr();
  const router = useRouter();

  const [selected, setSelected] = useState<string>(currentProfileId);
  const [pin, setPin] = useState("");
  const [mfaCode, setMfaCode] = useState("");
  const [needsMfa, setNeedsMfa] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [lockedForMs, setLockedForMs] = useState(0);

  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  useEffect(() => {
    if (lockedForMs <= 0) return;
    const timer = window.setInterval(() => {
      setLockedForMs((current) => Math.max(0, current - 1000));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [lockedForMs]);

  const selectedStaff = useMemo(
    () => staff.find((person) => person.id === selected) ?? null,
    [selected, staff],
  );

  const isSwitch = selected !== currentProfileId;

  function press(digit: string) {
    if (busy || lockedForMs > 0) return;
    setError(null);
    setPin((current) => (current.length >= 8 ? current : current + digit));
  }

  function backspace() {
    setError(null);
    setPin((current) => current.slice(0, -1));
  }

  async function submit() {
    if (busy || pin.length < 4) return;
    setBusy(true);
    setError(null);

    try {
      const response = await fetch("/api/auth/unlock", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          pin,
          profileId: selected,
          ...(needsMfa && mfaCode ? { mfaCode } : {}),
        }),
      });

      const data = (await response.json()) as {
        error?: string;
        remaining?: number | null;
        lockedForMs?: number;
      };

      if (response.ok) {
        router.replace(next || "/pos");
        return;
      }

      if (data.error === "locked") {
        setLockedForMs(data.lockedForMs ?? 15 * 60_000);
        setError(tr("PIN is locked. Try again later."));
      } else if (data.error === "mfa_required" || data.error === "mfa_not_enrolled" || data.error === "mfa_invalid") {
        setNeedsMfa(true);
        setError(
          data.error === "mfa_not_enrolled"
            ? tr("Two-factor is required but not set up for this account.")
            : tr("Enter the 6-digit code from your authenticator app."),
        );
      } else if (data.error === "rate_limited") {
        setError(tr("Too many attempts. Wait a minute."));
      } else {
        setPin("");
        setError(
          typeof data.remaining === "number" && data.remaining > 0
            ? tr("Wrong PIN. {count} attempt(s) left.", { count: data.remaining })
            : tr("Wrong PIN."),
        );
      }
    } catch {
      setError(tr("No connection — the PIN is checked on the server."));
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (/^[0-9]$/.test(event.key)) {
        press(event.key);
      } else if (event.key === "Backspace") {
        backspace();
      } else if (event.key === "Enter") {
        void submit();
      }
    }

    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  return (
    <div className="mx-auto flex min-h-dvh w-full max-w-md flex-col justify-center gap-5 px-4 py-8">
      <div className="flex flex-col items-center gap-1 text-center">
        <span className="inline-flex h-12 w-12 items-center justify-center rounded-full border bg-muted">
          <Icon name="lock" className="h-6 w-6" />
        </span>
        <h1 className="text-lg font-semibold">{tr("Screen locked")}</h1>
        <p className="text-sm text-muted-foreground">
          {reason === "idle"
            ? tr("Nobody used the till for {minutes} minutes.", { minutes: idleMinutes })
            : tr("Enter your PIN to continue.")}
        </p>
      </div>

      {staff.length > 1 && (
        <div className="flex flex-col gap-2">
          <p className="text-xs font-medium uppercase text-muted-foreground">{tr("Who is at the till?")}</p>
          <div className="grid max-h-40 grid-cols-2 gap-2 overflow-y-auto">
            {staff.map((person) => (
              <button
                key={person.id}
                type="button"
                onClick={() => {
                  setSelected(person.id);
                  setPin("");
                  setError(null);
                  setNeedsMfa(false);
                }}
                className={`flex min-h-[52px] flex-col items-start justify-center rounded-md border px-3 py-2 text-left text-sm ${
                  person.id === selected ? "border-foreground bg-muted" : "border-input hover:bg-muted/60"
                }`}
              >
                <span className="font-medium">{maskName(person.name)}</span>
                <span className="text-xs text-muted-foreground">{person.role}</span>
              </button>
            ))}
          </div>
        </div>
      )}

      <div className="flex flex-col items-center gap-3">
        <p className="text-sm text-muted-foreground">
          {selectedStaff ? maskName(selectedStaff.name) : tr("Select a staff member")}
          {isSwitch ? ` · ${tr("switching")}` : ""}
        </p>

        <div className="flex gap-2" aria-label={tr("PIN digits")}>
          {Array.from({ length: Math.max(pin.length, 4) }).map((_, index) => (
            <span
              key={index}
              data-filled={index < pin.length}
              className="h-3 w-3 rounded-full border border-foreground/40 data-[filled=true]:bg-foreground"
            />
          ))}
        </div>

        <input
          ref={inputRef}
          value={pin}
          onChange={(event) => setPin(event.target.value.replace(/\D/g, "").slice(0, 8))}
          inputMode="numeric"
          autoComplete="off"
          aria-label={tr("PIN")}
          className="sr-only"
        />

        <div className="grid w-full grid-cols-3 gap-2">
          {["1", "2", "3", "4", "5", "6", "7", "8", "9"].map((digit) => (
            <button
              key={digit}
              type="button"
              onClick={() => press(digit)}
              disabled={busy || lockedForMs > 0}
              className="min-h-[56px] rounded-md border border-input text-lg font-medium hover:bg-muted disabled:opacity-40"
            >
              {digit}
            </button>
          ))}
          <button
            type="button"
            onClick={backspace}
            disabled={busy || lockedForMs > 0}
            className="min-h-[56px] rounded-md border border-input text-sm hover:bg-muted disabled:opacity-40"
          >
            {tr("Clear")}
          </button>
          <button
            type="button"
            onClick={() => press("0")}
            disabled={busy || lockedForMs > 0}
            className="min-h-[56px] rounded-md border border-input text-lg font-medium hover:bg-muted disabled:opacity-40"
          >
            0
          </button>
          <button
            type="button"
            onClick={() => void submit()}
            disabled={busy || pin.length < 4 || lockedForMs > 0}
            className="min-h-[56px] rounded-md bg-foreground text-sm font-medium text-background disabled:opacity-40"
          >
            {busy ? tr("Checking…") : tr("Unlock")}
          </button>
        </div>

        {needsMfa && (
          <label className="flex w-full flex-col gap-1 text-sm">
            <span className="text-muted-foreground">{tr("Authenticator code")}</span>
            <input
              value={mfaCode}
              onChange={(event) => setMfaCode(event.target.value.replace(/\D/g, "").slice(0, 10))}
              inputMode="numeric"
              autoComplete="one-time-code"
              className="min-h-[44px] rounded-md border border-input px-3"
            />
          </label>
        )}

        {lockedForMs > 0 && (
          <p className="text-sm text-destructive" role="alert">
            {tr("{minutes} min lock", { minutes: Math.ceil(lockedForMs / 60_000) })}
          </p>
        )}

        {error && lockedForMs <= 0 && (
          <p className="text-sm text-destructive" role="alert">
            {error}
          </p>
        )}
      </div>

      <a href="/login" className="text-center text-xs text-muted-foreground underline">
        {tr("Sign in with email instead")}
      </a>
    </div>
  );
}
