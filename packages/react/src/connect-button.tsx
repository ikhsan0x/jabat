import { type ReactElement, useCallback, useEffect, useState } from "react";
import { AccountDialog, type AccountView } from "./account-dialog.tsx";
import { Avatar } from "./avatar.tsx";
import { ConnectModal } from "./connect-modal.tsx";
import { Glyph } from "./glyphs.tsx";
import { NetworkTile } from "./networks/network-tile.tsx";
import { shorten } from "./parts.tsx";
import { useJabat, useJabatStore } from "./provider.tsx";
import { useBalance } from "./use-balance.ts";
import { useName } from "./use-name.ts";

export interface ConnectButtonProps {
  /** Text shown while no wallet is connected. */
  readonly label?: string;
  /** Whether to show a button for the network, if the app uses several. Defaults to `true`. */
  readonly showNetwork?: boolean;
  /** Whether to show the balance next to the account, where there is room. Defaults to `true`. */
  readonly showBalance?: boolean;
}

/** Opens the connect modal, or shows the connected account and its network. */
export function ConnectButton({
  label = "Connect wallet",
  showNetwork = true,
  showBalance = true,
}: ConnectButtonProps): ReactElement {
  const { status } = useJabat();
  // Two components, so that connecting never carries an open modal over to the other state.
  return status === "connected" ? (
    <AccountButtons showNetwork={showNetwork} showBalance={showBalance} />
  ) : (
    <PairButton label={label} />
  );
}

function PairButton({ label }: { readonly label: string }): ReactElement {
  const [isOpen, setIsOpen] = useState(false);
  const close = useCallback(() => setIsOpen(false), []);
  return (
    <>
      <button type="button" className="jabat-button" onClick={() => setIsOpen(true)}>
        {label}
      </button>
      <ConnectModal open={isOpen} onClose={close} />
    </>
  );
}

type AccountButtonsProps = Required<Pick<ConnectButtonProps, "showNetwork" | "showBalance">>;

function AccountButtons({ showNetwork, showBalance }: AccountButtonsProps): ReactElement {
  const { chainId, address, walletWindow } = useJabat();
  const { config, networkOf } = useJabatStore();
  const balance = useBalance();
  const name = useName();
  const [view, setView] = useState<AccountView | null>(null);
  const close = useCallback(() => setView(null), []);
  const network = networkOf(chainId ?? "");
  const isBlocked = walletWindow === "blocked";

  useEffect(() => {
    // The wallet needs a click to open, so ask for one.
    if (isBlocked) setView("account");
  }, [isBlocked]);

  return (
    <>
      <div className="jabat-account-buttons">
        {showNetwork && config.chains.length > 1 && (
          <button
            type="button"
            className="jabat-button jabat-secondary"
            aria-label={`Network: ${network.name}`}
            onClick={() => setView("networks")}
          >
            <NetworkTile network={network} />
            <span className="jabat-wide-only">{network.name}</span>
            <Glyph name="down" />
          </button>
        )}
        <button
          type="button"
          className="jabat-button jabat-secondary"
          aria-label={`Connected account ${name ? `${name}, ${address}` : address}`}
          onClick={() => setView("account")}
        >
          {showBalance && balance.text && (
            <span className="jabat-wide-only jabat-button-balance">{balance.text}</span>
          )}
          <Avatar address={address ?? ""} />
          <span className="jabat-button-account">{name ?? shorten(address ?? "")}</span>
        </button>
      </div>
      {view && <AccountDialog key={view} start={view} balance={balance} onClose={close} />}
    </>
  );
}
