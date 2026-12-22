import { type ReactElement, useMemo } from "react";
import { encode } from "uqr";

interface QrCodeProps {
  readonly value: string;
  readonly label: string;
}

/** Size of the three corner squares that scanners look for. */
const EYE = 7;

export function QrCode({ value, label }: QrCodeProps): ReactElement {
  const { size, path } = useMemo(() => {
    const { size, data } = encode(value, { ecc: "L", border: 0 });
    const isEye = (x: number, y: number): boolean =>
      (x < EYE && y < EYE) || (x >= size - EYE && y < EYE) || (x < EYE && y >= size - EYE);
    let path = "";
    data.forEach((row, y) => {
      for (let x = 0; x < size; x++) {
        const start = x;
        while (row[x] && !isEye(x, y)) x++;
        if (x > start) path += `M${start} ${y}h${x - start}v1h${start - x}z`;
      }
    });
    return { size, path };
  }, [value]);

  const far = size - EYE;
  return (
    <svg viewBox={`0 0 ${size} ${size}`} role="img" aria-label={label}>
      <path d={path} shapeRendering="crispEdges" />
      {[
        [0, 0],
        [far, 0],
        [0, far],
      ].map(([x, y]) => (
        <g key={`${x} ${y}`} transform={`translate(${x} ${y})`}>
          <rect x="0.5" y="0.5" width="6" height="6" rx="1.6" fill="none" stroke="#000" />
          <rect x="2" y="2" width="3" height="3" rx="0.8" />
        </g>
      ))}
    </svg>
  );
}
