/**
 * Env diagnostics used by the middleware, /api/health and /api/setup-status.
 * Kabhi throw nahi karta — sirf batata hai kya missing hai.
 */

import { normalizeLocale, translate } from "@/lib/i18n";

export type EnvIssue = {
  key: string;
  problem: "missing" | "placeholder" | "too_short" | "invalid_url";
  hint: string;
};

const REQUIRED = [
  {
    key: "NEXT_PUBLIC_SUPABASE_URL",
    hint: "Supabase → Settings → API → Project URL (https://xxxx.supabase.co)",
    check: (value: string): EnvIssue["problem"] | null => {
      if (value.includes("your-project") || value === "") return "missing";
      try {
        new URL(value);
      } catch {
        return "invalid_url";
      }
      return null;
    },
  },
  {
    key: "NEXT_PUBLIC_SUPABASE_ANON_KEY",
    hint: "Supabase → Settings → API → anon public key",
    check: (value: string): EnvIssue["problem"] | null => {
      if (value === "" || value.includes("your-anon-key")) return "missing";
      if (value.length < 40) return "too_short";
      return null;
    },
  },
  {
    key: "SUPABASE_SERVICE_ROLE_KEY",
    hint: "Supabase → Settings → API → service_role key (secret rakhein)",
    check: (value: string): EnvIssue["problem"] | null => {
      if (value === "" || value.includes("your-service-role-key")) return "missing";
      if (value.length < 40) return "too_short";
      return null;
    },
  },
  {
    key: "SESSION_SECRET",
    hint: "Kam az kam 32 random characters — `npm run setup` khud bana deta hai",
    check: (value: string): EnvIssue["problem"] | null => {
      if (value === "" || value.includes("change-me")) return "missing";
      if (value.length < 32) return "too_short";
      return null;
    },
  },
] as const;

export function checkEnv(env: NodeJS.ProcessEnv = process.env): EnvIssue[] {
  const issues: EnvIssue[] = [];

  for (const rule of REQUIRED) {
    const raw = env[rule.key];
    const value = typeof raw === "string" ? raw.trim() : "";

    if (!value) {
      issues.push({ key: rule.key, problem: "missing", hint: rule.hint });
      continue;
    }

    const problem = rule.check(value);
    if (problem) issues.push({ key: rule.key, problem, hint: rule.hint });
  }

  return issues;
}

export function envIsReady(env: NodeJS.ProcessEnv = process.env): boolean {
  return checkEnv(env).length === 0;
}

export function setupPageHtml(issues: EnvIssue[], localeInput?: string | null): string {
  const locale = normalizeLocale(localeInput);
  const tr = (source: string, vars?: Record<string, string | number>) => translate(locale, source, vars);
  const dir = locale === "ur" ? "rtl" : "ltr";

  const problemText: Record<EnvIssue["problem"], string> = {
    missing: tr("is not set"),
    placeholder: tr("still holds the example value"),
    too_short: tr("is too short"),
    invalid_url: tr("is not a valid URL"),
  };

  const rows = issues
    .map(
      (issue) =>
        `<tr><td><code>${issue.key}</code></td><td>${problemText[issue.problem]}</td><td>${tr(issue.hint)}</td></tr>`,
    )
    .join("");

  return `<!doctype html>
<html lang="${locale}" dir="${dir}">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${tr("Setup incomplete")} — Restaurant SaaS</title>
<style>
  :root { color-scheme: light dark; }
  body { font-family: ${locale === "ur" ? '"Noto Nastaliq Urdu", "Jameel Noori Nastaleeq", system-ui, sans-serif' : 'system-ui, -apple-system, "Segoe UI", sans-serif'}; margin: 0; padding: 32px 20px; line-height: ${locale === "ur" ? "2" : "1.55"}; }
  main { max-width: 760px; margin: 0 auto; }
  h1 { font-size: 22px; margin: 0 0 8px; }
  p.lead { margin: 0 0 20px; opacity: .8; }
  table { border-collapse: collapse; width: 100%; font-size: 14px; }
  th, td { text-align: start; padding: 8px; border-bottom: 1px solid rgba(128,128,128,.3); vertical-align: top; }
  code { background: rgba(128,128,128,.18); padding: 2px 5px; border-radius: 4px; font-size: 13px; direction: ltr; display: inline-block; }
  pre { background: rgba(128,128,128,.15); padding: 12px; border-radius: 8px; overflow-x: auto; font-size: 13px; direction: ltr; }
  .box { border: 1px solid rgba(128,128,128,.35); border-radius: 10px; padding: 16px; margin-top: 20px; }
  ol { padding-inline-start: 20px; }
</style>
</head>
<body>
<main>
  <h1>${tr("Setup is incomplete")}</h1>
  <p class="lead">${tr("The app is running, but some values in <code>.env.local</code> are missing — so the Supabase client cannot be created.")}</p>

  <table>
    <thead><tr><th>${tr("Variable")}</th><th>${tr("Problem")}</th><th>${tr("Where to get it")}</th></tr></thead>
    <tbody>${rows}</tbody>
  </table>

  <div class="box">
    <strong>${tr("Fastest way (Windows/Mac/Linux):")}</strong>
    <pre>npm run setup</pre>
    <p>${tr("This command creates <code>.env.local</code>, generates <code>SESSION_SECRET</code> for you, and tells you which values to copy from Supabase.")}</p>
  </div>

  <div class="box">
    <strong>${tr("Manual way:")}</strong>
    <ol>
      <li>${tr("Copy <code>.env.example</code> from the project root to <code>apps/web/.env.local</code>")}</li>
      <li>${tr("In the Supabase dashboard go to <strong>Settings → API</strong> and paste the URL, anon key and service_role key")}</li>
      <li>${tr("Put 32+ random characters in <code>SESSION_SECRET</code>")}</li>
      <li>${tr("Keep <code>DEV_TENANT_SLUG=demo</code> (for local testing)")}</li>
      <li>${tr("Press <code>Ctrl+C</code> in the terminal, then run <code>npm run dev</code> again")}</li>
    </ol>
  </div>

  <div class="box">
    <strong>${tr("The database also has to be set up:")}</strong>
    <p>${tr("Run the files in <code>supabase/migrations/</code> in order in the Supabase SQL Editor: from <code>0001_foundation.sql</code> to the last file.")}</p>
  </div>

  <p style="margin-top:24px;font-size:13px;opacity:.7">${tr("Diagnostics:")} <code>npm run doctor</code> · ${tr("Health:")} <code>/api/health</code></p>
</main>
</body>
</html>`;
}
