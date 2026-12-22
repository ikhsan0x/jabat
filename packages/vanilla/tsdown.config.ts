import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { defineConfig, type UserConfig } from "tsdown";

const STYLES = "virtual:jabat-styles";
const REPLACEMENTS: Readonly<Record<string, string>> = {
  react: "preact/compat",
  "react/jsx-runtime": "preact/jsx-runtime",
  "react-dom/client": "preact/compat/client",
};
const HERE = fileURLToPath(import.meta.resolve("./src/index.tsx"));

/** Puts Preact in the place of React, and the styles into the code. */
const shared = (isBundled: boolean): UserConfig => ({
  target: "es2022",
  platform: "browser",
  loader: { ".webp": "dataurl", ".svg": "dataurl" },
  plugins: [
    {
      name: "jabat-vanilla",
      resolveId(id) {
        if (id === STYLES) return id;
        const replacement = REPLACEMENTS[id];
        if (!replacement) return null;
        // The components are in another package, which does not know Preact.
        return isBundled ? this.resolve(replacement, HERE) : { id: replacement, external: true };
      },
      load(id) {
        if (id !== STYLES) return null;
        const css = readFileSync(new URL("../react/src/styles.css", import.meta.url), "utf8");
        const short = css.replace(/\/\*.*?\*\//gs, "").replace(/\s+/g, " ");
        return `export default ${JSON.stringify(short)}`;
      },
    },
  ],
});

export default defineConfig([
  {
    ...shared(false),
    entry: { index: "src/index.tsx" },
    format: "esm",
    dts: true,
    sourcemap: true,
    deps: { onlyBundle: ["uqr"] },
  },
  {
    ...shared(true),
    // One file with everything in it, for a <script> tag.
    entry: { jabat: "src/global.ts" },
    format: "iife",
    globalName: "Jabat",
    minify: true,
    dts: false,
    clean: false,
    deps: { alwaysBundle: [/.*/], onlyBundle: false },
    outputOptions: { codeSplitting: false, entryFileNames: "jabat.global.js" },
    banner: {
      js: "/*! Jabat, MIT licence. Contains other work: see THIRD-PARTY-NOTICES.md of @jabat/vanilla */",
    },
  },
]);
