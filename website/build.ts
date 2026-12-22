/** Puts the example app and the documentation together into one website, in `dist`. */
import { appendFileSync, copyFileSync, cpSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pages } from "./pages.ts";
import { Renderer } from "./render.ts";

const root = join(import.meta.dirname, "..");
const output = join(import.meta.dirname, "dist");

rmSync(output, { recursive: true, force: true });
cpSync(join(root, "examples/react-app/dist"), output, { recursive: true });
mkdirSync(join(output, "docs"));
cpSync(join(root, "examples/vanilla"), join(output, "vanilla"), {
  recursive: true,
  filter: (path) => !path.endsWith(".md"),
});
copyFileSync(
  join(root, "packages/vanilla/dist/jabat.global.js"),
  join(output, "vanilla/jabat.global.js"),
);

const renderer = new Renderer(root);
for (const page of pages) {
  writeFileSync(join(output, "docs", `${page.slug || "index"}.html`), renderer.render(page));
}
copyFileSync(join(import.meta.dirname, "style.css"), join(output, "docs/style.css"));
appendFileSync(
  join(output, "_headers"),
  ["docs", "vanilla"]
    .map(
      (folder) =>
        `\n/${folder}/*\n  Cache-Control: public, max-age=0, must-revalidate, no-transform\n`,
    )
    .join(""),
);
console.log(`Built the app and ${pages.length} pages of documentation`);
