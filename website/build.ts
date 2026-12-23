/** Puts the landing page, the documentation and the example app together into one website, in `dist`. */
import {
  appendFileSync,
  copyFileSync,
  cpSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { build, type Plugin } from "vite";
import { renderLanding } from "./landing.ts";
import { FONT } from "./layout.ts";
import { legalPages, pages } from "./pages.ts";
import { Renderer } from "./render.ts";

const root = join(import.meta.dirname, "..");
const output = join(import.meta.dirname, "dist");
/** Where the pages are until Vite has bundled what they load. */
const input = join(import.meta.dirname, ".pages");

const renderer = new Renderer(root);
const documents = [
  { path: "/", html: renderLanding(root) },
  ...pages.map((page) => ({
    path: page.path,
    html: legalPages.includes(page) ? renderer.renderPlain(page) : renderer.render(page),
  })),
];
rmSync(input, { recursive: true, force: true });
const files = documents.map(({ path, html }) => {
  const file = join(input, path.endsWith("/") ? `${path}index.html` : `${path}.html`);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, html);
  return file;
});

rmSync(output, { recursive: true, force: true });
cpSync(join(root, "examples/react-app/dist"), output, { recursive: true });
cpSync(join(root, "examples/vanilla"), join(output, "vanilla"), {
  recursive: true,
  filter: (path) => !path.endsWith(".md"),
});
copyFileSync(
  join(root, "packages/vanilla/dist/jabat.global.js"),
  join(output, "vanilla/jabat.global.js"),
);
for (const file of ["mark.svg", "icon-512.png", "social.png"]) {
  copyFileSync(join(root, "brand", file), join(output, file));
}

/** Lets browsers load the typeface at once, and not only when they have read the style sheet. */
const preloadFont: Plugin = {
  name: "preload-font",
  transformIndexHtml: {
    order: "post",
    handler: (html, { bundle = {} }) => {
      const file = Object.keys(bundle).find((name) => name.includes(FONT));
      if (!file) throw new Error(`There is no ${FONT}`);
      return html.replace(`href="${FONT}"`, `href="/${file}"`);
    },
  },
};

const font = join(import.meta.dirname, "node_modules/@fontsource-variable/plus-jakarta-sans");
await build({
  configFile: false,
  root: input,
  publicDir: false,
  logLevel: "warn",
  resolve: {
    alias: { "/src": join(import.meta.dirname, "src") },
  },
  plugins: [preloadFont],
  build: {
    outDir: output,
    emptyOutDir: false,
    // The pages do not allow `data:` for fonts.
    assetsInlineLimit: 0,
    modulePreload: { polyfill: false },
    rolldownOptions: { input: files },
  },
});
writeFileSync(join(output, "assets/OFL.txt"), readFileSync(join(font, "LICENSE")));

const revalidate = "Cache-Control: public, max-age=0, must-revalidate, no-transform";
const paths = ["/docs/*", "/vanilla/*", ...legalPages.map(({ path }) => path)];
appendFileSync(
  join(output, "_headers"),
  paths.map((path) => `\n${path}\n  ${revalidate}\n`).join(""),
);
console.log(`Built the app and ${documents.length} pages`);
