import { existsSync, readFileSync, statSync } from "node:fs";
import { posix } from "node:path";
import hljs from "highlight.js/lib/core";
import bash from "highlight.js/lib/languages/bash";
import css from "highlight.js/lib/languages/css";
import json from "highlight.js/lib/languages/json";
import typescript from "highlight.js/lib/languages/typescript";
import xml from "highlight.js/lib/languages/xml";
import { Marked, type Token } from "marked";
import { escapeHtml, REPOSITORY, renderDocument } from "./layout.ts";
import { type Page, pages, sections } from "./pages.ts";

hljs.registerLanguage("bash", bash);
hljs.registerLanguage("css", css);
hljs.registerLanguage("json", json);
hljs.registerLanguage("ts", typescript);
hljs.registerLanguage("tsx", typescript);
hljs.registerLanguage("js", typescript);
for (const markup of ["html", "vue", "svelte"]) hljs.registerLanguage(markup, xml);

interface Heading {
  readonly depth: number;
  readonly id: string;
  readonly text: string;
}

/** Colors code, or returns it as it is if the language is not known. */
export const highlight = (code: string, language: string | undefined): string =>
  language && hljs.getLanguage(language)
    ? hljs.highlight(code, { language }).value
    : escapeHtml(code);

/** Returns the text of a token without its formatting. */
function plainText(tokens: readonly Token[]): string {
  return tokens
    .map((token) =>
      "tokens" in token && token.tokens
        ? plainText(token.tokens)
        : "text" in token
          ? String(token.text)
          : "",
    )
    .join("");
}

/** Gives headings the same ids as GitHub, so that links work in both places. */
function createSlugger(): (text: string) => string {
  const seen = new Map<string, number>();
  return (text) => {
    const slug = text
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\s_-]/gu, "")
      .trim()
      .replaceAll(" ", "-");
    const count = seen.get(slug) ?? 0;
    seen.set(slug, count + 1);
    return count === 0 ? slug : `${slug}-${count}`;
  };
}

/** Turns the repository's Markdown files into pages. Throws if a link leads nowhere. */
export class Renderer {
  readonly #root: string;
  readonly #sources = new Map<string, string>();
  readonly #headings = new Map<string, readonly Heading[]>();

  constructor(root: string) {
    this.#root = root;
    for (const { source } of pages) {
      const markdown = readFileSync(posix.join(root, source), "utf8");
      const slug = createSlugger();
      const headings = new Marked().lexer(markdown).flatMap((token): Heading[] => {
        if (token.type !== "heading") return [];
        const text = plainText(token.tokens ?? []);
        return [{ depth: token.depth, id: slug(text), text }];
      });
      this.#sources.set(source, markdown);
      this.#headings.set(source, headings);
    }
  }

  /** Returns a page of the documentation. */
  render(page: Page): string {
    const headings = this.#headings.get(page.source) ?? [];
    const outline = headings.filter(({ depth }) => depth === 2);
    return renderDocument({
      path: page.path,
      title: page.path === "/docs/" ? "Jabat documentation" : `${page.title} · Jabat`,
      description:
        "Documentation of Jabat, an open protocol for connecting crypto wallets to apps.",
      style: "docs",
      script: "site",
      body: `    <details class="menu">
      <summary>${escapeHtml(page.title)}</summary>
      ${this.#navigation(page)}
    </details>
    <div class="columns">
      <div class="sidebar">${this.#navigation(page)}</div>
      <main id="content">
${this.#renderContent(page.source)}
        ${this.#editLink(page)}
      </main>
      ${outline.length > 1 ? this.#outline(outline) : ""}
    </div>`,
    });
  }

  /** Returns a page that stands on its own. */
  renderPlain(page: Page): string {
    return renderDocument({
      path: page.path,
      title: `${page.title} · Jabat`,
      description: page.description ?? "",
      style: "docs",
      script: "site",
      body: `    <main id="content" class="plain">
${this.#renderContent(page.source)}
        ${this.#editLink(page)}
    </main>`,
    });
  }

  #editLink(page: Page): string {
    return `<p class="edit"><a href="${REPOSITORY}/edit/main/${page.source}">Improve this page</a></p>`;
  }

  #navigation(current: Page): string {
    const groups = sections.map(({ title, pages }) => {
      const items = pages.map((page) => {
        const marker = page === current ? ' aria-current="page"' : "";
        return `<li><a href="${page.path}"${marker}>${escapeHtml(page.title)}</a></li>`;
      });
      return `<h2>${title}</h2><ul>${items.join("")}</ul>`;
    });
    return `<nav class="documents" aria-label="Documentation">${groups.join("")}</nav>`;
  }

  #outline(headings: readonly Heading[]): string {
    const items = headings.map(
      ({ id, text }) => `<li><a href="#${id}">${escapeHtml(text)}</a></li>`,
    );
    return `<nav class="documents outline" aria-label="On this page"><h2>On this page</h2><ul>${items.join("")}</ul></nav>`;
  }

  #renderContent(source: string): string {
    const slug = createSlugger();
    const resolveLink = (href: string): string => this.#resolveLink(source, href);
    const marked = new Marked({
      renderer: {
        heading({ tokens, depth }) {
          const id = slug(plainText(tokens));
          const text = this.parser.parseInline(tokens);
          if (depth === 1) return `<h1>${text}</h1>\n`;
          return `<h${depth} id="${id}"><a href="#${id}">${text}</a></h${depth}>\n`;
        },
        link({ href, tokens }) {
          return `<a href="${escapeHtml(resolveLink(href))}">${this.parser.parseInline(tokens)}</a>`;
        },
        code({ text, lang }) {
          // Wide code scrolls, which has to work with the keyboard too.
          return `<pre tabindex="0"><code>${highlight(text, lang)}</code></pre>\n`;
        },
        // The logo is in the header of every page.
        html: ({ text }) => (text.startsWith("<picture>") ? "" : text),
        blockquote({ tokens, text }) {
          const kind = /^\[!(\w+)\]\n?/.exec(text)?.[1];
          const html = this.parser.parse(tokens);
          return kind
            ? `<aside class="note">${html.replace(/\[!\w+\]\s*/, "")}</aside>\n`
            : `<blockquote>${html}</blockquote>\n`;
        },
        table(token) {
          const cells = (row: typeof token.header, tag: string): string =>
            row
              .map(({ text, tokens }) => {
                // A heading without text would only confuse screen readers.
                const name = text === "" ? "td" : tag;
                return `<${name}>${this.parser.parseInline(tokens)}</${name}>`;
              })
              .join("");
          const rows = token.rows.map((row) => `<tr>${cells(row, "td")}</tr>`).join("");
          return `<div class="table" tabindex="0"><table><thead><tr>${cells(token.header, "th")}</tr></thead><tbody>${rows}</tbody></table></div>\n`;
        },
      },
    });
    return marked.parse(this.#sources.get(source) ?? "", { async: false });
  }

  /** Points links between the files at the pages, and all others at GitHub. */
  #resolveLink(source: string, href: string): string {
    const own = new RegExp(`^${REPOSITORY}/(?:blob|tree)/main/`);
    if (/^[a-z]+:/.test(href) && !own.test(href)) return href;
    const [path = "", hash] = href.split("#");
    const target = own.test(href)
      ? path.replace(own, "")
      : path === ""
        ? source
        : posix.join(posix.dirname(source), path);
    const file = posix.join(this.#root, target);
    if (!existsSync(file)) throw new Error(`${source} links to ${href}, which does not exist`);
    const isDirectory = statSync(file).isDirectory();
    const page = pages.find(
      (candidate) =>
        candidate.source === target ||
        (isDirectory && candidate.source === posix.join(target, "README.md")),
    );
    if (!page) return `${REPOSITORY}/${isDirectory ? "tree" : "blob"}/main/${target}`;
    if (hash && !this.#headings.get(page.source)?.some(({ id }) => id === hash)) {
      throw new Error(`${source} links to ${href}, but there is no such heading`);
    }
    return `${page.source === source ? "" : page.path}${hash ? `#${hash}` : ""}` || "#";
  }
}
