import { defineConfig } from "tsdown";

export default defineConfig({
  entry: ["src/index.ts", "src/protocol.ts", "src/sign-in.ts"],
  format: "esm",
  platform: "neutral",
  target: "es2022",
  dts: true,
  sourcemap: true,
});
