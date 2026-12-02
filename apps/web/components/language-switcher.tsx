"use client";

import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";

export function LanguageSwitcher({ current }: { current: string }) {
  const router = useRouter();

  async function setLocale(locale: string) {
    document.cookie = `locale=${locale}; path=/; max-age=${60 * 60 * 24 * 365}`;
    router.refresh();
  }

  return (
    <div className="flex gap-2" role="group" aria-label="Language">
      <Button
        variant={current === "en" ? "default" : "outline"}
        size="sm"
        onClick={() => setLocale("en")}
        aria-pressed={current === "en"}
      >
        EN
      </Button>
      <Button
        variant={current === "ur" ? "default" : "outline"}
        size="sm"
        onClick={() => setLocale("ur")}
        aria-pressed={current === "ur"}
      >
        اردو
      </Button>
    </div>
  );
}
