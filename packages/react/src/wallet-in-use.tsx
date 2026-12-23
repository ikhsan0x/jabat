import type { ReactElement } from "react";
import { FingerprintTile, Pane, QrTile, Tile } from "./parts.tsx";
import { useJabat } from "./provider.tsx";

interface WalletInUse {
  readonly name: string;
  readonly tile: ReactElement;
}

/** Returns how to show the wallet that is connected. A phone wallet does not say what it is. */
export function useWalletInUse(): WalletInUse {
  const { wallet, passkeyWallet } = useJabat();
  if (wallet) return { name: wallet.name, tile: <Tile {...wallet} /> };
  if (passkeyWallet) return { name: passkeyWallet.name, tile: <FingerprintTile /> };
  return { name: "Phone wallet", tile: <QrTile /> };
}

/** Shown while the passkey wallet has a question that the user may not have seen. */
export function WaitingPane({ onOpen }: { readonly onOpen?: () => void }): ReactElement {
  const { passkeyWallet, openPasskeyWallet } = useJabat();
  return (
    <Pane
      title="Your wallet is waiting"
      text={`Open ${passkeyWallet?.name} to see what this app asks for.`}
      picture={<FingerprintTile />}
    >
      <button
        type="button"
        className="jabat-button"
        onClick={() => {
          openPasskeyWallet();
          onOpen?.();
        }}
      >
        Open wallet
      </button>
    </Pane>
  );
}
