import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { open } from "../../packages/core/src/crypto.ts";
import { readSample, renderLanding, splitLines } from "../landing.ts";
import { legalPages, pages } from "../pages.ts";
import { Renderer } from "../render.ts";

const root = join(import.meta.dirname, "../..");
const renderer = new Renderer(root);
const landing = renderLanding(root);
const documents = new Map([
  ["/", landing],
  ...pages.map((page): [string, string] => [
    page.path,
    legalPages.includes(page) ? renderer.renderPlain(page) : renderer.render(page),
  ]),
]);

/** Pages that come from the example app, so they are not made here. */
const others = ["/demo", "/wallet", "/passkey", "/vanilla/"];

describe("the website", () => {
  it("has no link between its pages that leads nowhere", () => {
    for (const [path, html] of documents) {
      for (const [, href = ""] of html.matchAll(/<a [^>]*href="([^"]+)"/g)) {
        if (!href.startsWith("/") && !href.startsWith("#")) continue;
        const [page = "", hash] = href.split("#");
        const target = documents.get(page || path);
        if (!target) expect(others, `${path} links to ${href}`).toContain(page);
        else if (hash) expect(target, `${path} links to ${href}`).toContain(`id="${hash}"`);
      }
    }
  });

  it("leads to the terms, the privacy policy and the top from everywhere", () => {
    for (const [path, html] of documents) {
      for (const href of ["/terms", "/privacy", "#top"]) {
        expect(html, path).toContain(`href="${href}"`);
      }
    }
  });

  it("gives every page one main heading, and a title and a description of its own", () => {
    const titles = new Set<string | undefined>();
    for (const [path, html] of documents) {
      expect(html.match(/<h1/g), path).toHaveLength(1);
      expect(/<meta name="description" content="[^"]{20,}"/.test(html), path).toBe(true);
      titles.add(/<title>(.+)<\/title>/.exec(html)?.[1]);
    }
    expect(titles.size).toBe(documents.size);
  });

  it("has nothing in its pages that the security policy blocks", () => {
    for (const [path, html] of documents) {
      expect(html, path).not.toMatch(/<[^>]+ (style|on[a-z]+)="/);
      expect(html, path).not.toMatch(/<style|<script(?![^>]* src=)/);
    }
  });
});

describe("the landing page", () => {
  it("fills in every part", () => {
    expect(landing).not.toMatch(/\{\{|undefined|\[object/);
  });

  it("shows a message that is really sealed", () => {
    const cipher = /class="cipher">([0-9a-f]+)</.exec(landing)?.[1] ?? "";
    // The nonce, the text and the tag, in hex.
    expect(cipher).toHaveLength(2 * (24 + "Please sign: Hello from Jabat".length + 16));
    expect(() => open(new Uint8Array(32), cipher, "00")).toThrow();
  });

  it("takes its examples from the documentation", () => {
    const sample = { name: "", source: "docs/WALLETS.md", language: "ts" };
    expect(readSample(root, sample)).toContain("openPairing");
    expect(readSample(root, { ...sample, until: "// 3." })).not.toContain("// 3.");
    expect(() => readSample(root, { ...sample, until: "missing" })).toThrow("missing");
    expect(() => readSample(root, { ...sample, language: "cobol" })).toThrow("cobol");
  });

  it("keeps the colors of code that goes on over several lines", () => {
    expect(splitLines('a <span class="x">b\nc <i>d</i></span>\ne')).toEqual([
      'a <span class="x">b</span>',
      '<span class="x">c <i>d</i></span>',
      "e",
    ]);
  });
});
