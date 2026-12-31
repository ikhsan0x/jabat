import { describe, expect, it } from "vitest";
import css from "../src/styles.css?raw";
import { THEME_NAMES } from "../src/theme.ts";

type Colors = Readonly<Record<string, string>>;

/** Returns the colours that the style sheet sets for a theme. */
function colorsOf(theme: string): Colors {
  const start = css.indexOf(`[data-jabat-theme="${theme}"] {`);
  const block = css.slice(start, css.indexOf("}", start));
  return Object.fromEntries(
    [...block.matchAll(/--jabat-([a-z-]+): (#[0-9a-f]{6});/g)].map(([, name, value]) => [
      name,
      value,
    ]),
  );
}

const channels = (color: string): number[] =>
  [1, 3, 5].map((start) => Number.parseInt(color.slice(start, start + 2), 16));

/** What `color-mix(in srgb, …)` makes of a part of one colour on top of another. */
function mix(color: string, share: number, below: string): string {
  const under = channels(below);
  const mixed = channels(color).map((value, i) => value * share + (under[i] ?? 0) * (1 - share));
  return `#${mixed.map((value) => Math.round(value).toString(16).padStart(2, "0")).join("")}`;
}

function luminance(color: string): number {
  const [red = 0, green = 0, blue = 0] = channels(color).map((value) => {
    const share = value / 255;
    return share <= 0.04045 ? share / 12.92 : ((share + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}

function contrast(one: string, other: string): number {
  const [dark = 0, light = 0] = [luminance(one), luminance(other)].sort((a, b) => a - b);
  return (light + 0.05) / (dark + 0.05);
}

describe.each(Object.keys(THEME_NAMES).filter((theme) => theme !== "auto"))("%s", (theme) => {
  const colors = colorsOf(theme);
  const of = (name: string): string => colors[name] ?? "";

  it("sets every colour", () => {
    expect(Object.keys(colors).sort()).toEqual(Object.keys(colorsOf("light")).sort());
    expect(Object.keys(colors)).toHaveLength(10);
  });

  // What WCAG 2.2 asks for on level AA.
  it("has text that everyone can read", () => {
    const pairs: [string, string, string][] = [
      ["accent-text on accent", of("accent-text"), of("accent")],
      ...["surface", "tint", "hover", "border"].map((below): [string, string, string] => [
        `text on ${below}`,
        of("text"),
        of(below),
      ]),
      ...["surface", "tint", "hover"].map((below): [string, string, string] => [
        `muted on ${below}`,
        of("muted"),
        of(below),
      ]),
      ["good on its circle", of("good"), mix(of("good"), 0.14, of("surface"))],
      ["bad on its circle", of("bad"), mix(of("bad"), 0.14, of("surface"))],
      ["text in a warning", of("text"), mix(of("bad"), 0.12, of("surface"))],
    ];
    const unreadable = pairs
      .map(([what, one, other]) => `${what}: ${contrast(one, other).toFixed(2)}`)
      .filter((line) => Number(line.split(": ")[1]) < 4.5);
    expect(unreadable).toEqual([]);
  });

  it("has buttons that stand out", () => {
    expect(contrast(of("accent"), of("surface"))).toBeGreaterThan(3);
    expect(contrast(of("accent"), of("tint"))).toBeGreaterThan(3);
  });
});
