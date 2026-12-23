/**
 * The logo of Jabat, as numbers. Every file in `brand` is made from this one.
 *
 * Two hooks with the shape of a J hold on to each other: the app and the wallet. All points are on
 * a grid of 11 by 11 units, and all curves are circles with a radius of 1, 2 or 4 units. Strokes
 * are 2 units wide, and the gap between the hooks is 1 unit everywhere.
 */

/** Indigo and soga brown, the two dyes of Javanese batik. Both stand out on white and on black. */
export const colors = {
  app: "#4a5fd9",
  wallet: "#cb7422",
  ink: "#14161b",
  paper: "#f2f3f5",
} as const;

/** The size of the grid of the mark, in units. */
export const MARK_SIZE = 11;

/** The second hook is the first one, turned by 180 degrees around the middle. */
export const hooks = {
  app: "M9 0h2v7a4 4 0 0 1-8 0V4a1 1 0 0 1 2 0v3a2 2 0 0 0 4 0Z",
  wallet: "M2 11H0V4a4 4 0 0 1 8 0v3a1 1 0 0 1-2 0V4a2 2 0 0 0-4 0Z",
} as const;

/** The full circle in the middle of the letters a and b. */
const COUNTER = "M4 5a2 2 0 0 0 0 4 2 2 0 0 0 0-4Z";

/** Drawn like the mark: strokes of 2 units, the same three circles, and 11 units high. */
const letters = {
  j: {
    width: 2,
    path: "M0 3h2v7a4 4 0 0 1-4 4v-2a2 2 0 0 0 2-2ZM1 0a1 1 0 0 1 0 2 1 1 0 0 1 0-2Z",
  },
  a: { width: 8, path: `M4 3h4v8H4a4 4 0 0 1 0-8Z${COUNTER}` },
  b: { width: 8, path: `M0 0h2v3h2a4 4 0 0 1 0 8H0Z${COUNTER}` },
  t: { width: 5, path: "M0 0h2v3h3v2H2v2a2 2 0 0 0 2 2h1v2H4a4 4 0 0 1-4-4Z" },
} as const;

/** The gap before each letter: 1 unit next to a curve, 2 between straight strokes. */
const word = [
  { letter: "j", gap: 0 },
  { letter: "a", gap: 1 },
  { letter: "b", gap: 2 },
  { letter: "a", gap: 1 },
  { letter: "t", gap: 2 },
] as const;

/** The hook of the j takes up 2 of these. */
const WORD_GAP = 6;
const WORD_WIDTH = word.reduce((sum, { letter, gap }) => sum + gap + letters[letter].width, 0);
/** The j reaches 3 units below the line. */
const WORD_HEIGHT = 14;

const svg = (width: number, height: number, content: string): string =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}"><title>Jabat</title>${content}</svg>\n`;

const mark = (app: string = colors.app, wallet: string = colors.wallet): string =>
  `<path fill="${app}" d="${hooks.app}"/><path fill="${wallet}" d="${hooks.wallet}"/>`;

/** Returns the five letters, starting at the given x. */
export function drawWord(x: number, color: string): string {
  let position = x;
  const paths = word.map(({ letter, gap }) => {
    position += gap;
    const path = `<path transform="translate(${position})" d="${letters[letter].path}"/>`;
    position += letters[letter].width;
    return path;
  });
  return `<g fill="${color}">${paths.join("")}</g>`;
}

const logo = (text: string): string => {
  const start = MARK_SIZE + WORD_GAP;
  return svg(start + WORD_WIDTH, WORD_HEIGHT, `${mark()}${drawWord(start, text)}`);
};

/** The mark on a tile, with 3 units around it and corners with a radius of 4 units. */
const tile = (background: string, app?: string, wallet?: string): string =>
  svg(
    17,
    17,
    `<rect width="17" height="17" rx="4" fill="${background}"/><g transform="translate(3 3)">${mark(app, wallet)}</g>`,
  );

/** Every file made from the numbers above, by its path from the root of the repository. */
export const files: Readonly<Record<string, string>> = {
  "brand/mark.svg": svg(MARK_SIZE, MARK_SIZE, mark()),
  "brand/mark-one-color.svg": svg(
    MARK_SIZE,
    MARK_SIZE,
    `<path fill="currentColor" d="${hooks.app}${hooks.wallet}"/>`,
  ),
  "brand/logo-light.svg": logo(colors.ink),
  "brand/logo-dark.svg": logo(colors.paper),
  "brand/icon.svg": tile(colors.ink),
  "examples/react-app/public/app.svg": tile(colors.ink),
  "examples/react-app/public/wallet.svg": tile(colors.wallet, "#ffffff", colors.ink),
};
