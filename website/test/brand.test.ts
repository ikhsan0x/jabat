import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { colors, files, hooks, MARK_SIZE } from "../brand.ts";

type Point = readonly [x: number, y: number];

const STEPS = 90;

/** Walks along a path of straight lines and circular arcs, and checks each number on the way. */
function trace(path: string): Point[] {
  const points: Point[] = [];
  let [x, y, startX, startY] = [0, 0, 0, 0];
  const lineTo = (toX: number, toY: number): void => {
    for (let step = 1; step <= STEPS; step++) {
      points.push([x + ((toX - x) * step) / STEPS, y + ((toY - y) * step) / STEPS]);
    }
    [x, y] = [toX, toY];
  };
  for (const [, command = "", rest = ""] of path.matchAll(/([a-zA-Z])([^a-zA-Z]*)/g)) {
    const numbers = (rest.match(/-?[\d.]+/g) ?? []).map(Number);
    expect(numbers.every(Number.isInteger), `"${command}${rest}" is on the grid`).toBe(true);
    const [a = 0, b = 0] = numbers;
    if (command === "M") [x, y, startX, startY] = [a, b, a, b];
    else if (command === "H") lineTo(a, y);
    else if (command === "V") lineTo(x, a);
    else if (command === "h") lineTo(x + a, y);
    else if (command === "v") lineTo(x, y + a);
    else if (command === "Z") lineTo(startX, startY);
    else if (command === "a") {
      const [radiusX, radiusY, , , sweep, byX = 0, byY = 0] = numbers;
      expect(radiusX).toBe(radiusY);
      expect([1, 2, 4]).toContain(radiusX);
      // Every arc of the mark is half a circle, from left to right or back.
      expect([Math.abs(byX), byY]).toEqual([2 * (radiusX ?? 0), 0]);
      const middle = x + byX / 2;
      const direction = sweep ? 1 : -1;
      const from = byX > 0 ? Math.PI : 0;
      for (let step = 1; step <= STEPS; step++) {
        const angle = from + (direction * Math.PI * step) / STEPS;
        points.push([middle + a * Math.cos(angle), y + a * Math.sin(angle)]);
      }
      x += byX;
    } else throw new Error(`Unexpected command ${command}`);
  }
  return points;
}

const luminance = (color: string): number => {
  const [red = 0, green = 0, blue = 0] = [1, 3, 5]
    .map((start) => Number.parseInt(color.slice(start, start + 2), 16) / 255)
    .map((value) => (value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4));
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
};

const contrast = (one: string, other: string): number => {
  const [dark = 0, light = 0] = [luminance(one), luminance(other)].sort((a, b) => a - b);
  return (light + 0.05) / (dark + 0.05);
};

describe("the logo", () => {
  const app = trace(hooks.app);
  const wallet = trace(hooks.wallet);

  it("fills its grid from edge to edge", () => {
    for (const axis of [0, 1] as const) {
      const values = [...app, ...wallet].map((point) => point[axis]);
      expect(Math.min(...values)).toBeCloseTo(0);
      expect(Math.max(...values)).toBeCloseTo(MARK_SIZE);
    }
  });

  it("has two hooks that are the same, turned by 180 degrees", () => {
    expect(wallet).toHaveLength(app.length);
    app.forEach(([x, y], index) => {
      expect(wallet[index]?.[0]).toBeCloseTo(MARK_SIZE - x);
      expect(wallet[index]?.[1]).toBeCloseTo(MARK_SIZE - y);
    });
  });

  it("keeps the hooks exactly 1 unit apart wherever they face each other", () => {
    const gapAt = ([x, y]: Point): number =>
      Math.min(...wallet.map(([a, b]) => Math.hypot(x - a, y - b)));
    const isAt = (distance: number, expected: number): boolean =>
      Math.abs(distance - expected) < 1e-6;
    const facing = app.filter(
      ([x, y]) =>
        // The tip, which has the same middle as the other hook.
        (y <= 4 && isAt(Math.hypot(x - 4, y - 4), 1)) ||
        // The inside, which has the same middle as the other tip.
        (y >= 7 && isAt(Math.hypot(x - 7, y - 7), 2)) ||
        // The straight parts in between.
        (y >= 4 && y <= 7 && [3, 5, 9].some((side) => isAt(x, side))),
    );
    expect(facing.length).toBeGreaterThan(300);
    for (const point of facing) expect(gapAt(point), `${point}`).toBeCloseTo(1, 2);
    expect(Math.min(...app.map(gapAt))).toBeCloseTo(1, 2);
  });

  it("stands out on white and on black, so that one file does for both", () => {
    for (const color of [colors.app, colors.wallet]) {
      expect(contrast(color, "#ffffff")).toBeGreaterThan(3);
      expect(contrast(color, colors.ink)).toBeGreaterThan(3);
    }
  });

  it("is the same in every file", () => {
    const root = join(import.meta.dirname, "../..");
    for (const [path, content] of Object.entries(files)) {
      expect(readFileSync(join(root, path), "utf8"), path).toBe(content);
    }
  });
});
