import { type ReactElement, useEffect, useState } from "react";
import { Tile } from "../parts.tsx";
import type { Token } from "./tokens.ts";

let icons: Readonly<Record<string, string>> | null = null;

/** Tokens that stand for the currency of a network have its icon. */
const WRAPPED: Readonly<Record<string, string>> = {
  WAVAX: "AVAX",
  WBNB: "BNB",
  WETH: "ETH",
  WPOL: "POL",
};

/** The icon of a token. Loads the known ones when the first is shown. */
export function TokenTile({ token }: { readonly token: Token }): ReactElement {
  const { symbol, icon } = token;
  const [known, setKnown] = useState(icons);

  useEffect(() => {
    if (icon || known) return;
    let isCurrent = true;
    import("./icons.ts").then(
      ({ tokenIcons }) => {
        icons = tokenIcons;
        if (isCurrent) setKnown(tokenIcons);
      },
      // The first letter does as well.
      () => {},
    );
    return () => {
      isCurrent = false;
    };
  }, [icon, known]);

  return (
    <span className="jabat-network-tile">
      <Tile name={symbol} icon={icon ?? (known ? findIcon(known, symbol) : undefined)} />
    </span>
  );
}

/** Versions that came over a bridge, such as USDC.e and USD₮0, look like the original. */
function findIcon(known: Readonly<Record<string, string>>, symbol: string): string | undefined {
  const plain = symbol
    .toUpperCase()
    .replaceAll("₮", "T")
    .replace(/[^A-Z0-9]/g, "");
  return known[WRAPPED[plain] ?? plain] ?? known[plain.replace(/[E0]$/, "")];
}
