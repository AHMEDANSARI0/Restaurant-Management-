"use client";

import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { DEFAULT_THEME, SAMPLE_THEMES, themeToCssVariables, type ThemeTokens } from "@restaurant/theme-tokens";

interface ThemeContextValue {
  themeName: string;
  tokens: ThemeTokens;
  setTheme: (name: string) => void;
}

const ThemeContext = createContext<ThemeContextValue>({
  themeName: DEFAULT_THEME,
  tokens: SAMPLE_THEMES[DEFAULT_THEME],
  setTheme: () => {},
});

export function useTheme() {
  return useContext(ThemeContext);
}

export function ThemeProvider({
  children,
  initialTheme = DEFAULT_THEME,
  initialTokens,
}: {
  children: ReactNode;
  initialTheme?: string;
  initialTokens?: ThemeTokens;
}) {
  const [themeName, setThemeName] = useState(initialTheme);
  const [customTokens, setCustomTokens] = useState<ThemeTokens | null>(initialTokens ?? null);

  useEffect(() => {
    const tokens = customTokens ?? SAMPLE_THEMES[themeName] ?? SAMPLE_THEMES[DEFAULT_THEME];
    const vars = themeToCssVariables(tokens);
    const root = document.documentElement;
    Object.entries(vars).forEach(([key, value]) => root.style.setProperty(key, value));
    root.setAttribute("data-theme", themeName);
    try {
      localStorage.setItem("theme", themeName);
    } catch {
      // storage unavailable
    }
  }, [themeName, customTokens]);

  const tokens = customTokens ?? SAMPLE_THEMES[themeName] ?? SAMPLE_THEMES[DEFAULT_THEME];

  function setTheme(name: string) {
    setCustomTokens(null);
    setThemeName(name);
  }

  return (
    <ThemeContext.Provider value={{ themeName, tokens, setTheme }}>
      {children}
    </ThemeContext.Provider>
  );
}
