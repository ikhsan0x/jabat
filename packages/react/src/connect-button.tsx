import { type ReactElement, useCallback, useEffect, useState } from "react";
import { ConnectModal } from "./connect-modal.tsx";
import { Dialog } from "./dialog.tsx";
import { CopyButton, FingerprintTile, Pane, Row, Tile } from "./parts.tsx";
import type { PasskeyWalletPage } from "./passkey-wallet.ts";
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
  const { accounts, wallet, passkeyWallet, walletWindow, disconnect } = useJabat();
  const [isOpen, setIsOpen] = useState(false);
  const close = useCallback(() => setIsOpen(false), []);
  const address = addressOf(accounts[0] ?? "");
  const isBlocked = walletWindow === "blocked";

  useEffect(() => {
    // The wallet needs a click to open, so ask for one.
    if (isBlocked) setIsOpen(true);
  }, [isBlocked]);

  return (
    <>
      <button
        type="button"
        className="jabat-button jabat-secondary"
        aria-label={`Connected account ${address}`}
        onClick={() => setIsOpen(true)}
      >
        {wallet && <Tile {...wallet} />}
        {passkeyWallet && <FingerprintTile />}
        {shorten(address)}
      </button>
      {isOpen && (
        <Dialog title={passkeyWallet ? "Your wallet" : "Connected account"} onClose={close}>
          {passkeyWallet && walletWindow !== "closed" ? (
            <WaitingPane onOpen={close} />
          ) : (
            <>
              <div className="jabat-pane">
                {wallet && <Tile {...wallet} />}
                {passkeyWallet && <FingerprintTile />}
                <p className="jabat-address">{address}</p>
                <div className="jabat-buttons">
                  <CopyButton value={address} label="Copy address" />
                  <button type="button" className="jabat-button" onClick={disconnect}>
                    Disconnect
                  </button>
                </div>
              </div>
              {passkeyWallet && <ManageList />}
            </>
          )}
        </Dialog>
      )}
    </>
  );
}

/** Shown while the passkey wallet has a question that the user may not have seen. */
function WaitingPane({ onOpen }: { readonly onOpen: () => void }): ReactElement {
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
          onOpen();
        }}
      >
        Open wallet
      </button>
    </Pane>
  );
}

const PAGES: readonly { page: PasskeyWalletPage; name: string; note: string }[] = [
  { page: "backup", name: "Backup", note: "Keep a copy in your cloud" },
  { page: "phrase", name: "Recovery phrase", note: "Twelve words to write down" },
  { page: "passkeys", name: "Passkeys", note: "Add a device, or remove one" },
];

/** What the user can do in their wallet. The wallet does it, so the app never sees any of it. */
function ManageList(): ReactElement {
  const { openPasskeyWallet } = useJabat();
  return (
    <section className="jabat-manage" aria-label="Manage wallet">
      {PAGES.map(({ page, name, note }) => (
        <Row
          key={page}
          name={name}
          note={note}
          action="Open"
          onClick={() => openPasskeyWallet(page)}
        />
      ))}
    </section>
  );
}

/** Returns the address part of a CAIP-10 account id. */
function addressOf(account: string): string {
  return account.split(":").slice(2).join(":");
}

function shorten(address: string): string {
  return address.length > 13 ? `${address.slice(0, 6)}…${address.slice(-4)}` : address;
}
