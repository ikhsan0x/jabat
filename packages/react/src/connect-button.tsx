import { type ReactElement, useCallback, useEffect, useState } from "react";
import { AccountDialog, type AccountView } from "./account-dialog.tsx";
import { Avatar } from "./avatar.tsx";
import { ConnectModal } from "./connect-modal.tsx";
import { Glyph } from "./glyphs.tsx";
import { showAddress } from "./networks/network.ts";
import { NetworkTile } from "./networks/network-tile.tsx";
import { shorten } from "./parts.tsx";
import { useJabat, useJabatStore } from "./provider.tsx";
import { mustSignIn } from "./store.ts";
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
  const { config } = useJabatStore();
  const state = useJabat();
  const { signInStatus } = state;
  const [isOpen, setIsOpen] = useState(false);
  const open = useCallback(() => setIsOpen(true), []);
  const close = useCallback(() => setIsOpen(false), []);
  const isBlocked = state.walletWindow === "blocked" && signInStatus === "signing-in";
  const isSignedIn = signInStatus === "signed-in" || signInStatus === "unavailable";
  // The modal goes on with the sign-in, if there is one. Otherwise, it is over once connected.
  const isIn =
    state.status === "connected" && (isSignedIn || !isOpen) && !mustSignIn(state, config);

  useEffect(() => {
    // An open modal must not come back with the next disconnect.
    if (isIn) setIsOpen(false);
    // The wallet needs a click to open, so ask for one.
    else if (isBlocked) setIsOpen(true);
  }, [isIn, isBlocked]);

  return isIn ? (
    <AccountButtons showNetwork={showNetwork} showBalance={showBalance} />
  ) : (
    <>
      <button type="button" className="jabat-button" onClick={open}>
        {state.status === "connected" ? "Sign in" : label}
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
  const shown = showAddress(chainId, address ?? "");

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
          aria-label={`Connected account ${name ? `${name}, ${shown}` : shown}`}
          onClick={() => setView("account")}
        >
          {showBalance && balance.text && (
            <span className="jabat-wide-only jabat-button-balance">{balance.text}</span>
          )}
          <Avatar address={address ?? ""} />
          <span className="jabat-button-account">{name ?? shorten(shown)}</span>
        </button>
      </div>
      {view && <AccountDialog key={view} start={view} balance={balance} onClose={close} />}
    </>
  );
}
