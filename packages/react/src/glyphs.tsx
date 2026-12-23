import type { ReactElement } from "react";

const PATHS = {
  back: "M10 3 5 8l5 5",
  check: "m3 8.5 3.2 3L13 5",
  clock: "M8 14A6 6 0 1 0 8 2a6 6 0 0 0 0 12zM8 5v3l2 1.5",
  close: "m4 4 8 8m0-8-8 8",
  copy: "M6 6h7v7H6zM10 6V3H3v7h3",
  down: "m4 6.5 4 4 4-4",
  external: "M6.5 3.5H3.5v9h9V9.5M9 2.5h4.5V7M13.5 2.5 7.5 8.5",
  failed: "M8 14A6 6 0 1 0 8 2a6 6 0 0 0 0 12zM8 5v3.5M8 11v.01",
  next: "m6 3 5 5-5 5",
  send: "M8 13.5V3M4.5 6.5 8 3l3.5 3.5",
  settings:
    "M8 10a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM6.7 1.8h2.6l.4 1.8 1.2.7 1.8-.6 1.3 2.3-1.4 1.2v1.6l1.4 1.2-1.3 2.3-1.8-.6-1.2.7-.4 1.8H6.7l-.4-1.8-1.2-.7-1.8.6-1.3-2.3 1.4-1.2V7.2L2 6l1.3-2.3 1.8.6 1.2-.7z",
  receive: "M8 2.5v7.5m0 0 3.5-3.5M8 10 4.5 6.5M2.5 13.5h11",
} as const;

export type GlyphName = keyof typeof PATHS;

/** A small line drawing. It only repeats what the text next to it says. */
export function Glyph({ name }: { readonly name: GlyphName }): ReactElement {
  return (
    <svg className="jabat-glyph" viewBox="0 0 16 16" aria-hidden="true">
      <path d={PATHS[name]} />
    </svg>
  );
}
