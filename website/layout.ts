/** What all pages have in common, except for the demo. */
import { drawWord, hooks, MARK_SIZE } from "./brand.ts";

export const ORIGIN = "https://jabat.kevincode.space";
export const REPOSITORY = "https://github.com/ikhsan0x/jabat";

/** The part of the typeface that every page needs. The build puts the name of its file in place. */
export const FONT = "plus-jakarta-sans-latin-wght-normal";

export const escapeHtml = (text: string): string =>
  text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");

const logo = `<svg class="logo" viewBox="0 0 54 14" role="img" aria-label="Jabat"><path class="app" d="${hooks.app}"/><path class="wallet" d="${hooks.wallet}"/>${drawWord(MARK_SIZE + 6, "currentColor")}</svg>`;

const footer: readonly {
  readonly title: string;
  readonly links: readonly (readonly [text: string, href: string])[];
}[] = [
  {
    title: "Use it",
    links: [
      ["Demo", "/demo"],
      ["Documentation", "/docs/"],
      ["Protocol", "/docs/protocol"],
      ["npm", "https://www.npmjs.com/org/jabat"],
    ],
  },
  {
    title: "Take part",
    links: [
      ["Source code", REPOSITORY],
      ["Contributing", `${REPOSITORY}/blob/main/CONTRIBUTING.md`],
      ["Report a vulnerability", `${REPOSITORY}/blob/main/SECURITY.md`],
      ["Logo", `${REPOSITORY}/tree/main/brand`],
    ],
  },
  {
    title: "Rules",
    links: [
      ["Terms of Service", "/terms"],
      ["Privacy Policy", "/privacy"],
      ["License", `${REPOSITORY}/blob/main/LICENSE`],
    ],
  },
];

export interface Document {
  /** The address of the page, such as `/docs/react`. */
  readonly path: string;
  readonly title: string;
  readonly description: string;
  /** The style sheet and the script in `src`, without the ending. */
  readonly style: string;
  readonly script: string;
  /** Everything between the header and the footer, which has an element with the id `content`. */
  readonly body: string;
}

/** Returns a whole page. Vite puts the files that it needs in place. */
export function renderDocument(document: Document): string {
  const { path, style, script, body } = document;
  const title = escapeHtml(document.title);
  const description = escapeHtml(document.description);
  const navigation = [
    ["Docs", "/docs/"],
    ["Demo", "/demo"],
    ["GitHub", REPOSITORY],
  ].map(([text, href]) => {
    const isCurrent = href === "/docs/" && path.startsWith("/docs/");
    return `<a href="${href}"${isCurrent ? ' aria-current="true"' : ""}>${text}</a>`;
  });
  const groups = footer.map(({ title, links }) => {
    const items = links.map(([text, href]) => `<li><a href="${href}">${text}</a></li>`);
    return `<div><h2>${title}</h2><ul>${items.join("")}</ul></div>`;
  });
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <meta name="color-scheme" content="light dark" />
    <meta name="theme-color" content="#ffffff" media="(prefers-color-scheme: light)" />
    <meta name="theme-color" content="#101218" media="(prefers-color-scheme: dark)" />
    <title>${title}</title>
    <meta name="description" content="${description}" />
    <link rel="canonical" href="${ORIGIN}${path}" />
    <meta property="og:type" content="website" />
    <meta property="og:url" content="${ORIGIN}${path}" />
    <meta property="og:title" content="${title}" />
    <meta property="og:description" content="${description}" />
    <meta property="og:image" content="${ORIGIN}/social.png" />
    <meta property="og:image:alt" content="The logo of Jabat, drawn on a grid" />
    <meta name="twitter:card" content="summary_large_image" />
    <link rel="icon" href="/mark.svg" type="image/svg+xml" />
    <link rel="apple-touch-icon" href="/icon-512.png" />
    <link rel="preload" href="${FONT}" as="font" type="font/woff2" crossorigin />
    <link rel="stylesheet" href="/src/base.css" />
    <link rel="stylesheet" href="/src/${style}.css" />
    <script type="module" src="/src/${script}.ts"></script>
  </head>
  <body>
    <a class="skip" href="#content">Skip to the content</a>
    <header class="top" id="top" tabindex="-1">
      <a class="brand" href="/">${logo}</a>
      <nav aria-label="Main">${navigation.join("")}</nav>
    </header>
${body}
    <footer class="bottom">
      <div class="about">
        ${logo}
        <p>Jabat comes from <i lang="id">jabat tangan</i>, Indonesian for handshake.</p>
      </div>
      ${groups.join("\n      ")}
    </footer>
    <a class="to-top" href="#top" data-hidden>
      <svg viewBox="0 0 48 48" aria-hidden="true">
        <circle class="track" cx="24" cy="24" r="22" />
        <circle class="read" cx="24" cy="24" r="22" pathLength="1" />
        <path d="M24 32V17M17 23l7-7 7 7" />
      </svg>
      <span>Back to top</span>
    </a>
  </body>
</html>
`;
}
