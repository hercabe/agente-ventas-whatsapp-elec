import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
      // server-only lanza fuera de un Server Component; en tests es un no-op.
      "server-only": fileURLToPath(new URL("./tests/stubs/server-only.ts", import.meta.url)),
    },
  },
  test: {
    include: ["src/**/*.test.ts", "tests/**/*.test.ts", "mcp/**/*.test.ts"],
    environment: "node",
    // Los tests de base levantan PGlite (WASM): más lentos al arrancar.
    testTimeout: 30_000,
    hookTimeout: 60_000,
  },
});
