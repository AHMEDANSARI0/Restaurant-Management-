"use client";

import { SAMPLE_THEMES } from "@restaurant/theme-tokens";
import { useTheme } from "@/components/theme-provider";
import { Button } from "@/components/ui/button";

export function ThemeSwitcher() {
  const { themeName, setTheme } = useTheme();
  return (
    <div className="flex gap-2" role="group" aria-label="Theme">
      {Object.keys(SAMPLE_THEMES).map((name) => (
        <Button
          key={name}
          variant={themeName === name ? "default" : "outline"}
          size="sm"
          onClick={() => setTheme(name)}
          aria-pressed={themeName === name}
        >
          {name.charAt(0).toUpperCase() + name.slice(1)}
        </Button>
      ))}
    </div>
  );
}
