import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

const source = (path: string): string =>
  fileURLToPath(new URL(`./packages/${path}`, import.meta.url));

/** Finds a module that only `@jabat/vanilla` depends on. */
const fromVanilla = createRequire(source("vanilla/package.json"));
const asPreact = (react: string, preact: string) => ({
  find: new RegExp(`^${react}$`),
  // Has to be the ES module, or there would be two copies of Preact.
  replacement: fromVanilla.resolve(preact).replace("/cjs/", "/esm/").replace(/\.js$/, ".mjs"),
});

const interfaceTests =
  "packages/react/test/{account,calls,kisinode,react,send,sign-in,theme}.test.tsx";

export default defineConfig({
  resolve: {
    // Test against source, so running the tests needs no prior build.
    alias: [
      { find: /^@jabat\/core$/, replacement: source("core/src/index.ts") },
      { find: /^@jabat\/core\/protocol$/, replacement: source("core/src/protocol.ts") },
      { find: /^@jabat\/core\/sign-in$/, replacement: source("core/src/sign-in.ts") },
      { find: /^@jabat\/relay$/, replacement: source("relay/src/index.ts") },
    ],
  },
  test: {
    projects: [
      {
        extends: true,
        test: {
          name: "packages",
          include: ["{packages,examples}/*/test/**/*.test.{ts,tsx}", "website/test/*.test.ts"],
          exclude: ["packages/vanilla/**"],
          // Otherwise, the text of a style sheet is empty.
          css: { include: /styles\.css/ },
        },
      },
      {
        // `@jabat/vanilla` draws the components of `@jabat/react` with Preact, so their tests have to
        // pass with it as well.
        extends: true,
        resolve: {
          alias: [
            asPreact("react", "preact/compat"),
            asPreact("react-dom/client", "preact/compat/client"),
            asPreact("react/jsx-runtime", "preact/jsx-runtime"),
            asPreact("react/jsx-dev-runtime", "preact/jsx-dev-runtime"),
            asPreact("@testing-library/react", "@testing-library/preact"),
            { find: "virtual:jabat-styles", replacement: source("vanilla/test/styles.ts") },
          ],
        },
        test: {
          name: "preact",
          include: ["packages/vanilla/test/**/*.test.tsx", interfaceTests],
          setupFiles: "packages/vanilla/test/setup.ts",
        },
      },
    ],
  },
});
