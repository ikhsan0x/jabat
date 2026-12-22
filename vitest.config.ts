import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

const source = (path: string): string =>
  fileURLToPath(new URL(`./packages/${path}`, import.meta.url));

export default defineConfig({
  resolve: {
    // Test against source, so running the tests needs no prior build.
    alias: [
      { find: /^@jabat\/core$/, replacement: source("core/src/index.ts") },
      { find: /^@jabat\/core\/protocol$/, replacement: source("core/src/protocol.ts") },
      { find: /^@jabat\/relay$/, replacement: source("relay/src/index.ts") },
    ],
  },
  test: {
    include: ["packages/*/test/**/*.test.{ts,tsx}"],
  },
});
