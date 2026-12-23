/** Makes the landing page from `src/landing.html`, the examples in the documentation and drawings. */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { encode } from "uqr";
import {
  deriveSessionKeys,
  deriveSessionSecret,
  generateKeyPair,
  randomSecret,
  seal,
} from "../packages/core/src/crypto.ts";
import { hooks } from "./brand.ts";
import { escapeHtml, ORIGIN, renderDocument } from "./layout.ts";
import { highlight } from "./render.ts";

const MESSAGE = "Please sign: Hello from Jabat";

interface Sample {
  readonly name: string;
  readonly source: string;
  readonly language: string;
  /** Leaves out everything from this line on. */
  readonly until?: string;
}

const samples: readonly Sample[] = [
  { name: "React", source: "packages/react/README.md", language: "tsx" },
  { name: "Any website", source: "packages/vanilla/README.md", language: "html" },
  { name: "wagmi", source: "packages/wagmi/README.md", language: "ts" },
  { name: "Wallets", source: "docs/WALLETS.md", language: "ts", until: "// 3." },
];

/** Returns the first example in that language, so that this page shows what the documentation does. */
export function readSample(root: string, { source, language, until }: Sample): string {
  const markdown = readFileSync(join(root, source), "utf8");
  const code = markdown.split(`\`\`\`${language}\n`)[1]?.split("\n```")[0];
  if (!code) throw new Error(`${source} has no example in ${language}`);
  if (!until) return code;
  const end = code.indexOf(until);
  if (end < 0) throw new Error(`The example in ${source} has no "${until}"`);
  return code.slice(0, end).trimEnd();
}

/** Puts each line into an element of its own. Colors can go on over several lines. */
export function splitLines(html: string): string[] {
  const open: string[] = [];
  return html.split("\n").map((line) => {
    const start = open.join("");
    for (const [tag] of line.matchAll(/<span[^>]*>|<\/span>/g)) {
      if (tag === "</span>") open.pop();
      else open.push(tag);
    }
    return `${start}${line}${"</span>".repeat(open.length)}`;
  });
}

function drawTabs(root: string): string {
  const panels = samples.map((sample, index) => {
    const lines = splitLines(highlight(readSample(root, sample), sample.language));
    const code = lines.map((line) => `<span class="line">${line || " "}</span>`).join("");
    return `<div class="panel" id="code-${index}"><h3>${sample.name}</h3><pre tabindex="0"><code>${code}</code></pre></div>`;
  });
  return `<div class="tab-list" aria-label="Examples" hidden></div>${panels.join("")}`;
}

/** Draws the code of the demo, which works if somebody scans it. */
function drawQrCode(x: number, y: number, size: number): string {
  const { data, size: count } = encode(`${ORIGIN}/demo`, { border: 0 });
  const path = data
    .flatMap((row, top) => row.map((isDark, left) => (isDark ? `M${left} ${top}h1v1h-1z` : "")))
    .join("");
  return `<g transform="translate(${x} ${y}) scale(${size / count})"><path d="${path}" shape-rendering="crispEdges"/></g>`;
}

const mark = `<path class="app" d="${hooks.app}"/><path class="wallet" d="${hooks.wallet}"/>`;

/** The middle of the gap between the hooks, which is where messages go through, in hundredths. */
const GAP = "M850 0V700a150 150 0 0 1-300 0V400a150 150 0 0 0-300 0v700";

const range = (count: number): number[] => Array.from({ length: count }, (_, index) => index);

const clasp = `<svg class="clasp" viewBox="-1.1 -1.1 13.2 13.2" aria-hidden="true">
          <g class="grid down">${range(12).map((x) => `<path d="M${x}-1v13"/>`)}</g>
          <g class="grid across">${range(12).map((y) => `<path d="M-1 ${y}h13"/>`)}</g>
          ${mark}
          <g transform="scale(0.01)">
            <path class="passing" d="${GAP}" pathLength="20" />
            <g class="circles">${[400, 700].flatMap((middle) => [100, 200, 400].map((radius) => `<circle cx="${middle}" cy="${middle}" r="${radius}" pathLength="1"/>`)).join("")}</g>
          </g>
        </svg>`.replaceAll(">,<", "><");

const stage = `<svg class="stage" viewBox="0 0 400 360" role="img" aria-label="An app and a wallet on a phone, with a relay between them">
            <path class="link" d="M208 64h84" /><path class="link" d="M318 90v50" />
            <path class="sent first" d="M208 64h84" pathLength="10" /><path class="sent second" d="M318 90v50" pathLength="10" />
            <path class="back first" d="M318 140v-50" pathLength="10" /><path class="back second" d="M292 64h-84" pathLength="10" />
            <circle class="relay" cx="318" cy="64" r="26" /><text class="small" x="318" y="26">Relay</text>
            <g class="letter"><rect x="307" y="56" width="22" height="16" rx="3" /><path d="m308 58 10 7 10-7" /></g>
            <rect class="frame" x="8" y="24" width="200" height="168" rx="16" /><path class="frame" d="M8 58h200" />
            <text class="name" x="26" y="46">Your app</text>
            <g class="qr"><rect x="52" y="69" width="112" height="112" rx="8" />${drawQrCode(60, 77, 96)}</g>
            <g class="done here"><circle cx="108" cy="110" r="22" /><path d="m99 110 6 7 12-13" pathLength="1" /><text x="108" y="160">Connected</text></g>
            <rect class="frame" x="262" y="140" width="112" height="208" rx="24" /><path class="notch" d="M306 152h24" />
            <g class="idle"><g transform="translate(296 216) scale(4)">${mark}</g></g>
            <g class="ask"><text x="318" y="214">Connect to</text><text class="name" x="318" y="234">Your app?</text><rect class="approve" x="280" y="262" width="76" height="32" rx="10" /><text class="approve-text" x="318" y="283">Approve</text></g>
            <g class="done there"><circle cx="318" cy="232" r="22" /><path d="m309 232 6 7 12-13" pathLength="1" /><text x="318" y="282">Connected</text></g>
            <g transform="translate(66 236) scale(9)"><g class="hands">${mark}</g></g>
          </svg>`;

const wayScan = `<svg viewBox="0 0 160 96" aria-hidden="true">
              <g class="corners">${["32 8", "96 8", "32 56"].map((at) => `<g><g transform="translate(${at})"><rect class="line app" x="2" y="2" width="28" height="28" rx="6"/><rect class="app" x="11" y="11" width="10" height="10" rx="2"/></g></g>`).join("")}</g>
              <g class="dots wallet">${["76 14", "76 30", "76 46", "92 46", "60 46", "44 46", "108 46", "124 46", "76 62", "92 62", "108 62", "76 78", "100 78", "124 70", "116 86"].map((at) => `<circle cx="${at.split(" ")[0]}" cy="${at.split(" ")[1]}" r="4"/>`).join("")}</g>
              <path class="beam" d="M20 48h120" />
            </svg>`;

const wayExtension = `<svg viewBox="0 0 160 96" aria-hidden="true">
              <rect class="line faint" x="10" y="10" width="140" height="84" rx="12" /><path class="line faint" d="M10 38h140" />
              <g class="wallets"><circle class="app" cx="72" cy="24" r="7"/><circle class="wallet" cx="92" cy="24" r="7"/><circle class="app" cx="112" cy="24" r="7"/><circle class="wallet" cx="132" cy="24" r="7"/></g>
              <g class="popup"><rect class="card" x="78" y="44" width="62" height="42" rx="8" /><path class="line app" d="M88 56h42" /><path class="line wallet" d="M88 68h26" /></g>
            </svg>`;

const wayFingerprint = `<svg viewBox="0 0 160 96" aria-hidden="true">
              <g class="ridges"><path class="line app" pathLength="1" d="M80 90V52"/><path class="line wallet" pathLength="1" d="M68 88V50a12 12 0 0 1 24 0v26"/><path class="line app" pathLength="1" d="M56 80V50a24 24 0 0 1 48 0v36"/><path class="line wallet" pathLength="1" d="M44 68V50a36 36 0 0 1 72 0v26"/></g>
            </svg>`;

const wayPhone = `<svg viewBox="0 0 160 96" aria-hidden="true">
              <rect class="line faint" x="52" y="4" width="56" height="90" rx="12" />
              <g class="screens"><rect class="app" x="62" y="20" width="36" height="26" rx="6" /><rect class="wallet" x="62" y="54" width="36" height="26" rx="6" /></g>
              <path class="line app turn" pathLength="1" d="M118 33a17 17 0 0 1 0 34" /><path class="line app turn" pathLength="1" d="m125 61-7 6 7 6" />
              <path class="line wallet turn" pathLength="1" d="M42 67a17 17 0 0 1 0-34" /><path class="line wallet turn" pathLength="1" d="m35 39 7-6-7-6" />
            </svg>`;

const window = `<div class="window" data-scene role="img" aria-label="The account window of sari.eth. It sends 25 USDC to budi.eth, and shows when that is confirmed.">
          <div class="who">
            <svg viewBox="0 0 48 48"><circle class="app" cx="24" cy="24" r="24"/>${[45, 135, 225, 315].map((angle) => `<ellipse cx="24" cy="13" rx="5" ry="8" transform="rotate(${angle} 24 24)"/>`).join("")}</svg>
            <span>sari.eth</span><b>0.42 ETH</b>
          </div>
          <div class="chips"><span class="send">Send</span><span>Receive</span><span>Copy</span></div>
          <div class="row"><span class="coin app">$</span><span>USD Coin</span><b class="change"><i>125 USDC</i><i>100 USDC</i></b></div>
          <div class="row"><span class="coin wallet">W</span><span>Wrapped Ether</span><b>0.08 WETH</b></div>
          <div class="row sent">
            <svg viewBox="0 0 32 32"><circle class="disc" cx="16" cy="16" r="16"/><circle class="busy" cx="16" cy="16" r="8" pathLength="1"/><path class="tick" d="m10 16 4 5 8-9" pathLength="1"/></svg>
            <span>Sent 25 USDC<small>to budi.eth</small></span><b class="change"><i>Pending</i><i>Confirmed</i></b>
          </div>
          <div class="prompt">Approve with your fingerprint</div>
        </div>`;

const hub = `<svg class="hub" viewBox="0 0 400 200" aria-hidden="true">
            <g class="lines">${["M200 100 60 36", "M200 100 40 104", "M200 100 72 168", "M200 100 340 36", "M200 100 360 104", "M200 100 328 168"].map((d) => `<path d="${d}" pathLength="1"/>`).join("")}</g>
            <g class="ends app"><circle cx="60" cy="36" r="12"/><circle cx="40" cy="104" r="12"/><circle cx="72" cy="168" r="12"/></g>
            <g class="ends wallet"><circle cx="340" cy="36" r="12"/><circle cx="360" cy="104" r="12"/><circle cx="328" cy="168" r="12"/></g>
            <g class="center"><circle class="disc" cx="200" cy="100" r="38"/><g transform="translate(180.2 80.2) scale(3.6)">${mark}</g></g>
          </svg>`;

/** Seals the message for real, for those who see the page without its script. */
function sealExample(): string {
  const app = generateKeyPair();
  const wallet = generateKeyPair();
  const secret = deriveSessionSecret("app", app, wallet.publicKey, randomSecret());
  const keys = deriveSessionKeys("app", secret);
  return seal(keys.send, MESSAGE, keys.outbox);
}

export function renderLanding(root: string): string {
  const parts: Readonly<Record<string, string>> = {
    clasp,
    stage,
    window,
    hub,
    message: escapeHtml(MESSAGE),
    cipher: sealExample(),
    code: drawTabs(root),
    mark: `<svg class="closing-mark" viewBox="0 -4 11 19" aria-hidden="true">${mark}</svg>`,
    check: `<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="12"/><path d="m7 12.500 3.500 3.500 6.500-8" pathLength="1"/></svg>`,
    ring: `<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="10.500" pathLength="1"/></svg>`,
    "way-scan": wayScan,
    "way-extension": wayExtension,
    "way-fingerprint": wayFingerprint,
    "way-phone": wayPhone,
  };
  const template = readFileSync(join(import.meta.dirname, "src/landing.html"), "utf8");
  const body = template.replace(/\{\{([\w-]+)\}\}/g, (_, name: string) => {
    const part = parts[name];
    if (part === undefined) throw new Error(`There is no "${name}" for the landing page`);
    return part;
  });
  return renderDocument({
    path: "/",
    title: "Jabat · The handshake between apps and wallets",
    description:
      "An open protocol and SDK for connecting crypto wallets to apps, encrypted from end to end. MIT licensed.",
    style: "landing",
    script: "landing",
    body: body.trimEnd(),
  });
}
