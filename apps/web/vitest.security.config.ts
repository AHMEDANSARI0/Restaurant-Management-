import { defineConfig } from "vitest/config";
import path from "node:path";

export default defineConfig({
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "."),
    },
  },
  test: {
    include: ["../../tests/security/**/*.test.ts"],
    environment: "node",
    testTimeout: 60000,
  },
});
