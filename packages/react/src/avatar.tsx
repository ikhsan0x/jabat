import { type ReactElement, useMemo } from "react";

/** A picture that is always the same for an address, so that people recognise their account. */
export function Avatar({ address }: { readonly address: string }): ReactElement {
  const [background, blobs] = useMemo(() => draw(address.toLowerCase()), [address]);
  return (
    <svg className="jabat-tile jabat-avatar" viewBox="0 0 32 32" aria-hidden="true">
      <rect width="32" height="32" fill={background} />
      {blobs.map(({ x, y, radius, color }) => (
        <circle key={color} cx={x} cy={y} r={radius} fill={color} />
      ))}
    </svg>
  );
}

interface Blob {
  readonly x: number;
  readonly y: number;
  readonly radius: number;
  readonly color: string;
}

function draw(seed: string): readonly [string, readonly Blob[]] {
  const random = createRandom(seed);
  const hue = Math.floor(random() * 360);
  // Neighbours on the colour wheel go together, whatever the first one is.
  const color = (shift: number, lightness: number): string =>
    `hsl(${(hue + shift) % 360} 72% ${lightness}%)`;
  const blob = (color: string, radius: number): Blob => ({
    x: Math.round(random() * 32),
    y: Math.round(random() * 32),
    radius,
    color,
  });
  return [
    color(0, 60),
    [blob(color(35, 70), 17), blob(color(325, 52), 12), blob(color(70, 80), 7)],
  ];
}

/** Mulberry32, seeded with an FNV-1a hash. Good enough for pictures, and for nothing else. */
function createRandom(seed: string): () => number {
  let state = 0x811c9dc5;
  for (const character of seed) {
    state = Math.imul(state ^ character.charCodeAt(0), 0x01000193);
  }
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
}
