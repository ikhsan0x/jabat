import { defineConfig } from "tsdown";

export default defineConfig({
  entry: ["src/index.ts"],
  format: "esm",
  platform: "neutral",
  target: "es2022",
  dts: true,
  sourcemap: true,
  loader: { ".webp": "dataurl", ".svg": "dataurl" },
  // Everything here uses client-only React APIs.
  banner: { js: '"use client";' },
});
