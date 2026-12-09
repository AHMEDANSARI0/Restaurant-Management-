"use client";

import { useState } from "react";
import { useTr } from "@/lib/i18n/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";

/**
 * Phase 57 — security settings form + 2FA setup.
 *
 * Form sirf numbers/flags bhejta hai; asli check server par hai (permission +
 * audit). 2FA ka secret ek dafa dikhta hai — usi waqt phone mein daalna hota
 * hai, warna dobara enroll.
 */

export type SecurityFormValues = {
  idleMinutes: number;
  lockoutAttempts: number;
  lockoutMinutes: number;
  mfaRequired: boolean;
  maskPii: boolean;
};

export type MfaState = {
  enrolled: boolean;
  enabledAt: string | null;
  lastUsedAt: string | null;
  failedAttempts: number;
  lockedFor: string | null;
};

export function SecurityPanel({
  initial,
  role,
  mfa,
}: {
  initial: SecurityFormValues;
  role: string;
  mfa: MfaState;
}) {
  const tr = useTr();
  const [values, setValues] = useState<SecurityFormValues>(initial);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [enrollment, setEnrollment] = useState<{
    secret: string;
    otpauthUri: string;
    recoveryCodes: string[];
  } | null>(null);
  const [code, setCode] = useState("");
  const [mfaBusy, setMfaBusy] = useState(false);
  const [enrolled, setEnrolled] = useState(mfa.enrolled);

  function setField<K extends keyof SecurityFormValues>(key: K, value: SecurityFormValues[K]) {
    setValues((current) => ({ ...current, [key]: value }));
  }

  async function save() {
    setSaving(true);
    setMessage(null);
    setError(null);

    try {
      const response = await fetch("/api/security/settings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(values),
      });

      if (response.ok) {
        setMessage(tr("Saved."));
      } else {
        const data = (await response.json()) as { error?: string };
        setError(
          data.error === "forbidden"
            ? tr("Only an owner or manager can change security settings.")
            : tr("Could not save — please try again."),
        );
      }
    } catch {
      setError(tr("No connection — the change was not saved."));
    } finally {
      setSaving(false);
    }
  }

  async function startEnroll() {
    setMfaBusy(true);
    setError(null);

    try {
      const response = await fetch("/api/security/mfa", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "enroll" }),
      });

      const data = (await response.json()) as {
        secret?: string;
        otpauthUri?: string;
        recoveryCodes?: string[];
        error?: string;
      };

      if (response.ok && data.secret && data.otpauthUri) {
        setEnrollment({
          secret: data.secret,
          otpauthUri: data.otpauthUri,
          recoveryCodes: data.recoveryCodes ?? [],
        });
      } else {
        setError(tr("Could not set up two-factor — please try again."));
      }
    } catch {
      setError(tr("No connection — try again."));
    } finally {
      setMfaBusy(false);
    }
  }

  async function verifyCode() {
    setMfaBusy(true);
    setError(null);

    try {
      const response = await fetch("/api/security/mfa", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "verify", code }),
      });

      if (response.ok) {
        setEnrolled(true);
        setEnrollment(null);
        setCode("");
        setMessage(tr("Two-factor is on."));
      } else {
        setError(tr("Wrong code — check the phone clock."));
      }
    } catch {
      setError(tr("No connection — try again."));
    } finally {
      setMfaBusy(false);
    }
  }

  async function disableMfa() {
    setMfaBusy(true);
    setError(null);

    try {
      const response = await fetch("/api/security/mfa", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "disable", code }),
      });

      if (response.ok) {
        setEnrolled(false);
        setCode("");
        setMessage(tr("Two-factor is off."));
      } else {
        setError(tr("Could not turn it off — check the code."));
      }
    } catch {
      setError(tr("No connection — try again."));
    } finally {
      setMfaBusy(false);
    }
  }

  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <Card>
        <CardHeader>
          <CardTitle className="text-base">{tr("Session and PIN")}</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <label className="flex flex-col gap-1 text-sm">
            <span className="font-medium">{tr("Lock the till after (minutes idle)")}</span>
            <Input
              type="number"
              min={1}
              max={240}
              value={values.idleMinutes}
              onChange={(event) => setField("idleMinutes", Number(event.target.value) || 15)}
            />
            <span className="text-xs text-muted-foreground">
              {tr("Staff must re-enter a PIN after this many quiet minutes.")}
            </span>
          </label>

          <div className="grid grid-cols-2 gap-3">
            <label className="flex flex-col gap-1 text-sm">
              <span className="font-medium">{tr("Wrong PINs before lock")}</span>
              <Input
                type="number"
                min={1}
                max={20}
                value={values.lockoutAttempts}
                onChange={(event) => setField("lockoutAttempts", Number(event.target.value) || 5)}
              />
            </label>
            <label className="flex flex-col gap-1 text-sm">
              <span className="font-medium">{tr("Lock duration (minutes)")}</span>
              <Input
                type="number"
                min={1}
                max={1440}
                value={values.lockoutMinutes}
                onChange={(event) => setField("lockoutMinutes", Number(event.target.value) || 15)}
              />
            </label>
          </div>

          <label className="flex items-start gap-2 text-sm">
            <input
              type="checkbox"
              checked={values.mfaRequired}
              onChange={(event) => setField("mfaRequired", event.target.checked)}
              className="mt-1"
            />
            <span>
              <span className="font-medium">{tr("Require two-factor for owners and managers")}</span>
              <span className="block text-xs text-muted-foreground">
                {tr("A 6-digit code from the authenticator app is asked together with the PIN.")}
              </span>
            </span>
          </label>

          <label className="flex items-start gap-2 text-sm">
            <input
              type="checkbox"
              checked={values.maskPii}
              onChange={(event) => setField("maskPii", event.target.checked)}
              className="mt-1"
            />
            <span>
              <span className="font-medium">{tr("Mask customer phone numbers and names")}</span>
              <span className="block text-xs text-muted-foreground">
                {tr("Waiters and cashiers see the last 4 digits only.")}
              </span>
            </span>
          </label>

          <div className="flex items-center gap-2">
            <Button onClick={() => void save()} disabled={saving}>
              {saving ? tr("Saving…") : tr("Save security settings")}
            </Button>
            {message && (
              <span className="text-sm text-emerald-700" role="status">
                {message}
              </span>
            )}
            {error && (
              <span className="text-sm text-destructive" role="alert">
                {error}
              </span>
            )}
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center justify-between text-base">
            <span>{tr("Two-factor (TOTP)")}</span>
            <Badge variant={enrolled ? "secondary" : "outline"}>
              {enrolled ? tr("On") : tr("Off")}
            </Badge>
          </CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-3 text-sm">
          <p className="text-muted-foreground">
            {enrolled
              ? tr("Codes are asked with the PIN when the tenant requires two-factor.")
              : tr("Add this account to Google Authenticator, Authy or Microsoft Authenticator.")}
          </p>

          <dl className="grid grid-cols-2 gap-2 text-xs text-muted-foreground">
            <dt>{tr("Enabled")}</dt>
            <dd>{mfa.enabledAt ? new Date(mfa.enabledAt).toLocaleString("en-PK") : "—"}</dd>
            <dt>{tr("Last used")}</dt>
            <dd>{mfa.lastUsedAt ? new Date(mfa.lastUsedAt).toLocaleString("en-PK") : "—"}</dd>
            <dt>{tr("Wrong codes")}</dt>
            <dd>{mfa.failedAttempts}</dd>
            <dt>{tr("Role")}</dt>
            <dd>{role}</dd>
          </dl>

          {!enrollment && !enrolled && (
            <Button variant="outline" onClick={() => void startEnroll()} disabled={mfaBusy}>
              {mfaBusy ? tr("Working…") : tr("Set up authenticator")}
            </Button>
          )}

          {enrollment && (
            <div className="flex flex-col gap-3 rounded-md border p-3">
              <p className="font-medium">{tr("1. Add this key to your app")}</p>
              <code className="break-all rounded bg-muted px-2 py-1 text-xs">{enrollment.secret}</code>
              <p className="break-all text-xs text-muted-foreground">{enrollment.otpauthUri}</p>

              <p className="font-medium">{tr("2. Enter the 6-digit code")}</p>
              <Input
                value={code}
                onChange={(event) => setCode(event.target.value.replace(/\D/g, "").slice(0, 6))}
                inputMode="numeric"
                placeholder="123456"
              />
              <Button onClick={() => void verifyCode()} disabled={mfaBusy || code.length < 6}>
                {mfaBusy ? tr("Checking…") : tr("Turn on two-factor")}
              </Button>

              {enrollment.recoveryCodes.length > 0 && (
                <div className="text-xs">
                  <p className="font-medium">{tr("Recovery codes — write these down now")}</p>
                  <p className="text-muted-foreground">
                    {tr("Each code works once if the phone is lost.")}
                  </p>
                  <ul className="mt-1 grid grid-cols-2 gap-1 font-mono">
                    {enrollment.recoveryCodes.map((recovery) => (
                      <li key={recovery}>{recovery}</li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}

          {enrolled && (
            <div className="flex flex-col gap-2 rounded-md border p-3">
              <Label htmlFor="mfa-off-code">{tr("Code to turn it off")}</Label>
              <Input
                id="mfa-off-code"
                value={code}
                onChange={(event) => setCode(event.target.value.replace(/\D/g, "").slice(0, 6))}
                inputMode="numeric"
                placeholder="123456"
              />
              <Button variant="outline" onClick={() => void disableMfa()} disabled={mfaBusy || code.length < 6}>
                {mfaBusy ? tr("Working…") : tr("Turn off two-factor")}
              </Button>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
