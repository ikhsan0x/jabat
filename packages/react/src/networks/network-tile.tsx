import { type ReactElement, useEffect, useState } from "react";
import { Tile } from "../parts.tsx";
import type { Network } from "./network.ts";

let icons: Readonly<Record<string, string>> | null = null;

/** The icon of a network. Loads the known ones when the first is shown. */
export function NetworkTile({ network }: { readonly network: Network }): ReactElement {
  const { chainId, name, icon, isTestnet } = network;
  const [known, setKnown] = useState(icons);

  useEffect(() => {
    if (icon || known) return;
    let isCurrent = true;
    import("./icons.ts").then(
      ({ networkIcons }) => {
        icons = networkIcons;
        if (isCurrent) setKnown(networkIcons);
      },
      // The first letter of the name does as well.
      () => {},
    );
    return () => {
      isCurrent = false;
    };
  }, [icon, known]);

  return (
    <span className={isTestnet ? "jabat-network-tile jabat-testnet" : "jabat-network-tile"}>
      <Tile name={name} icon={icon ?? known?.[chainId]} />
    </span>
  );
}
