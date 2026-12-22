import { type ReactElement, useCallback, useState } from "react";
import { ConnectModal } from "./connect-modal.tsx";
import { Dialog } from "./dialog.tsx";
import { CopyButton, Tile } from "./parts.tsx";
import { useJabat } from "./provider.tsx";

export interface ConnectButtonProps {
  /** Text shown while no wallet is connected. */
  readonly label?: string;
}

/** Opens the connect modal, or shows the connected account. */
export function ConnectButton({ label = "Connect wallet" }: ConnectButtonProps): ReactElement {
  const { status } = useJabat();
  // Two components, so that connecting never carries an open modal over to the other state.
  return status === "connected" ? <AccountButton /> : <PairButton label={label} />;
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

function AccountButton(): ReactElement {
  const { accounts, wallet, disconnect } = useJabat();
  const [isOpen, setIsOpen] = useState(false);
  const address = addressOf(accounts[0] ?? "");
  return (
    <>
      <button
        type="button"
        className="jabat-button jabat-secondary"
        aria-label={`Connected account ${address}`}
        onClick={() => setIsOpen(true)}
      >
        {wallet && <Tile {...wallet} />}
        {shorten(address)}
      </button>
      {isOpen && (
        <Dialog title="Connected account" onClose={() => setIsOpen(false)}>
          <div className="jabat-pane">
            {wallet && <Tile {...wallet} />}
            <p className="jabat-address">{address}</p>
            <div className="jabat-buttons">
              <CopyButton value={address} label="Copy address" />
              <button type="button" className="jabat-button" onClick={disconnect}>
                Disconnect
              </button>
            </div>
          </div>
        </Dialog>
      )}
    </>
  );
}

/** Returns the address part of a CAIP-10 account id. */
function addressOf(account: string): string {
  return account.split(":").slice(2).join(":");
}

function shorten(address: string): string {
  return address.length > 13 ? `${address.slice(0, 6)}…${address.slice(-4)}` : address;
}
