import { defineConfig } from "vitest/config";
import path from "node:path";

export default defineConfig({
  // .tsx components (jaise components/icons.tsx) tests mein import ho sakein.
  esbuild: { jsx: "automatic" },
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "."),
      "@restaurant/money": path.resolve(__dirname, "../../packages/money/src/index.ts"),
      "@restaurant/billing": path.resolve(__dirname, "../../packages/billing/src/index.ts"),
      "@restaurant/config": path.resolve(__dirname, "../../packages/config/src/index.ts"),
      "@restaurant/validators": path.resolve(__dirname, "../../packages/validators/src/index.ts"),
      "@restaurant/theme-tokens": path.resolve(__dirname, "../../packages/theme-tokens/src/index.ts"),
      "@restaurant/settings-engine": path.resolve(__dirname, "../../packages/settings-engine/src/index.ts"),
    },
  },
  test: {
    include: ["../../tests/unit/**/*.test.ts"],
    environment: "node",
  },
});
