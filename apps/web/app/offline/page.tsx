import type { Metadata } from "next";
import { getTr } from "@/lib/i18n/server";
import { Icon } from "@/components/icons";

export const metadata: Metadata = { title: "Offline" };

/**
 * Phase 20 — jab internet na ho aur page cache mein bhi na mile.
 * Service worker isi page ko dikhata hai (public path, bina login).
 */
export default async function OfflinePage() {
  const tr = await getTr();

  return (
    <main className="mx-auto flex min-h-screen max-w-md flex-col items-center justify-center gap-4 p-6 text-center">
      <span className="flex size-14 items-center justify-center rounded-full border bg-muted">
        <Icon name="alert-triangle" className="size-6 text-muted-foreground" />
      </span>
      <h1 className="font-heading text-xl font-semibold">{tr("No internet")}</h1>
      <p className="text-sm text-muted-foreground">
        {tr("This screen needs internet. Saved orders are safe and will sync by themselves.")}
      </p>
      <a
        href="/pos"
        className="inline-flex min-h-[44px] items-center rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground"
      >
        {tr("Try again")}
      </a>
    </main>
  );
}
