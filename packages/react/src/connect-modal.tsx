import { type ExtensionWallet, JabatError } from "@jabat/core";
import { type ReactElement, type ReactNode, useEffect, useRef, useState } from "react";
import { Dialog } from "./dialog.tsx";
import { CopyButton, QrTile, Tile } from "./parts.tsx";
import { useJabat, useJabatStore } from "./provider.tsx";
import { QrCode } from "./qr-code.tsx";
import { installAdvice, type SuggestedWallet } from "./wallets/suggested-wallet.ts";
import { useSuggestedWallets } from "./wallets/use-suggested-wallets.ts";

export interface ConnectModalProps {
  readonly open: boolean;
  /** Called when the user closes the modal, and when a wallet was connected. */
  readonly onClose: () => void;
}

export function ConnectModal({ open, onClose }: ConnectModalProps): ReactElement | null {
  const { status } = useJabat();
  const isConnected = status === "connected";

  useEffect(() => {
    if (open && isConnected) onClose();
  }, [open, isConnected, onClose]);

  return open && !isConnected ? <ConnectDialog onClose={onClose} /> : null;
}

/** What the detail pane is about. */
type Selection =
  | { readonly kind: "pairing" }
  | { readonly kind: "installed"; readonly wallet: ExtensionWallet }
  | { readonly kind: "suggested"; readonly wallet: SuggestedWallet };

const PAIRING: Selection = { kind: "pairing" };

function ConnectDialog({ onClose }: { readonly onClose: () => void }): ReactElement {
  const { usesEthereum } = useJabatStore();
  const { uri, wallet: connecting, wallets, error, connect, cancel } = useJabat();
  const suggestions = useSuggestedWallets(usesEthereum, wallets);
  const [selection, setSelection] = useState<Selection>(PAIRING);
  /** Narrow screens show either the list or the detail pane. Wide ones always show both. */
  const [isDetailOpen, setIsDetailOpen] = useState(false);
  const listRef = useRef<HTMLDivElement>(null);
  const detailRef = useRef<HTMLElement>(null);

  useEffect(() => {
    void connect();
    return cancel;
  }, [connect, cancel]);

  useEffect(() => {
    // The button that opened the pane is gone on a narrow screen, so take the focus along.
    if (isDetailOpen && listRef.current?.offsetParent === null) detailRef.current?.focus();
  }, [isDetailOpen]);

  const showPairing = (): void => {
    setSelection(PAIRING);
    if (!uri) void connect();
  };

  const choose = (next: Selection): void => {
    setIsDetailOpen(true);
    if (next.kind === "pairing") {
      showPairing();
      return;
    }
    setSelection(next);
    if (next.kind === "installed") void connect(next.wallet);
    // Reading about another wallet means giving up on the one that is asking.
    else if (connecting) cancel();
  };

  return (
    <Dialog
      title="Connect a wallet"
      className={isDetailOpen ? "jabat-connect jabat-detail-open" : "jabat-connect"}
      onClose={onClose}
      onBack={
        isDetailOpen
          ? () => {
              setIsDetailOpen(false);
              showPairing();
            }
          : undefined
      }
    >
      <div ref={listRef} className="jabat-list">
        <WalletList
          installed={wallets}
          suggestions={suggestions}
          selection={selection}
          onChoose={choose}
        />
      </div>
      <section ref={detailRef} className="jabat-detail" aria-label="Details" tabIndex={-1}>
        {selection.kind === "suggested" ? (
          <InstallPane wallet={selection.wallet} />
        ) : error ? (
          <Pane
            title="Not connected"
            text={describeError(error, selection)}
            picture={<SelectionTile selection={selection} />}
            isAlert
          >
            <button
              type="button"
              className="jabat-button"
              onClick={() => void connect(selection.kind === "installed" ? selection.wallet : null)}
            >
              Try again
            </button>
          </Pane>
        ) : selection.kind === "installed" ? (
          <ApprovalPane wallet={selection.wallet} />
        ) : (
          <PairingPane uri={uri} />
        )}
      </section>
    </Dialog>
  );
}

interface WalletListProps {
  readonly installed: readonly ExtensionWallet[];
  readonly suggestions: readonly SuggestedWallet[];
  readonly selection: Selection;
  readonly onChoose: (selection: Selection) => void;
}

function WalletList({
  installed,
  suggestions,
  selection,
  onChoose,
}: WalletListProps): ReactElement {
  const { usesEthereum, usesSolana } = useJabatStore();
  const [query, setQuery] = useState("");
  const matches = ({ name }: { readonly name: string }): boolean =>
    name.toLowerCase().includes(query.trim().toLowerCase());
  const shownInstalled = installed.filter(matches);
  const shownSuggestions = suggestions.filter(matches);
  const isEmpty = shownInstalled.length === 0 && shownSuggestions.length === 0;

  return (
    <>
      {suggestions.length > 0 && (
        <input
          type="search"
          className="jabat-search"
          placeholder="Search wallets"
          aria-label="Search wallets"
          autoComplete="off"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
      )}
      <div className="jabat-scroll">
        <WalletRow
          tile={<QrTile />}
          name="Phone wallet"
          note="QR code or link"
          isSelected={selection.kind === "pairing"}
          onClick={() => onChoose(PAIRING)}
        />
        <WalletGroup title="Installed" wallets={shownInstalled}>
          {(wallet) => (
            <WalletRow
              key={wallet.id}
              tile={<Tile {...wallet} />}
              name={wallet.name}
              // Some extensions are there twice, once for each kind of chain.
              {...(usesEthereum && usesSolana && !("provider" in wallet) && { note: "Solana" })}
              isSelected={selection.kind === "installed" && selection.wallet.id === wallet.id}
              onClick={() => onChoose({ kind: "installed", wallet })}
            />
          )}
        </WalletGroup>
        <WalletGroup title="More wallets" wallets={shownSuggestions}>
          {(wallet) => (
            <WalletRow
              key={wallet.chromeId}
              tile={<Tile {...wallet} />}
              name={wallet.name}
              action="Get"
              isSelected={selection.kind === "suggested" && selection.wallet === wallet}
              onClick={() => onChoose({ kind: "suggested", wallet })}
            />
          )}
        </WalletGroup>
        {query && isEmpty && (
          <p className="jabat-empty" role="status">
            No wallet called “{query}”. If you have it installed, reload this page.
          </p>
        )}
      </div>
    </>
  );
}

interface WalletGroupProps<T> {
  readonly title: string;
  readonly wallets: readonly T[];
  readonly children: (wallet: T) => ReactElement;
}

function WalletGroup<T>({ title, wallets, children }: WalletGroupProps<T>): ReactElement | null {
  if (wallets.length === 0) return null;
  return (
    <section className="jabat-group">
      <h3>{title}</h3>
      {wallets.map(children)}
    </section>
  );
}

interface WalletRowProps {
  readonly tile: ReactElement;
  readonly name: string;
  readonly note?: string;
  readonly action?: string;
  readonly isSelected: boolean;
  readonly onClick: () => void;
}

function WalletRow({
  tile,
  name,
  note,
  action,
  isSelected,
  onClick,
}: WalletRowProps): ReactElement {
  return (
    <button type="button" className="jabat-row" aria-pressed={isSelected} onClick={onClick}>
      {tile}
      <span className="jabat-name">
        {name}
        {note && <small>{note}</small>}
      </span>
      {action && <span className="jabat-action">{action}</span>}
    </button>
  );
}

interface PaneProps {
  readonly title: string;
  readonly text: string;
  readonly picture: ReactElement;
  readonly isAlert?: boolean;
  readonly children?: ReactNode;
}

function Pane({ title, text, picture, isAlert, children }: PaneProps): ReactElement {
  return (
    <div className="jabat-pane" role={isAlert ? "alert" : undefined}>
      {picture}
      <div className="jabat-text">
        <h3>{title}</h3>
        <p>{text}</p>
      </div>
      {children && <div className="jabat-buttons">{children}</div>}
    </div>
  );
}

function PairingPane({ uri }: { readonly uri: string | null }): ReactElement {
  return (
    <div className="jabat-pane jabat-pairing">
      <div className="jabat-qr" aria-busy={!uri}>
        {uri && <QrCode value={uri} label="QR code to connect a wallet" />}
      </div>
      <div className="jabat-text">
        <h3>Connect a phone wallet</h3>
        <p>Scan the code, or use the link, with a wallet that supports Jabat.</p>
      </div>
      <div className="jabat-buttons">
        {uri && (
          <a className="jabat-button jabat-touch-only" href={uri}>
            Open in wallet
          </a>
        )}
        <CopyButton value={uri} label="Copy link" />
      </div>
    </div>
  );
}

function ApprovalPane({ wallet }: { readonly wallet: ExtensionWallet }): ReactElement {
  const { config } = useJabatStore();
  return (
    <Pane
      title={`Approve in ${wallet.name}`}
      text="No window? Click the wallet icon in your browser toolbar."
      picture={
        <div className="jabat-handshake">
          <Tile {...config.metadata} />
          <Tile {...wallet} />
        </div>
      }
    />
  );
}

function InstallPane({ wallet }: { readonly wallet: SuggestedWallet }): ReactElement {
  const { url, label, text, needsReload } = installAdvice(wallet);
  return (
    <Pane title={`Get ${wallet.name}`} text={text} picture={<Tile {...wallet} />}>
      <a className="jabat-button" href={url} target="_blank" rel="noreferrer">
        {label}
      </a>
      {needsReload && (
        <button
          type="button"
          className="jabat-button jabat-secondary"
          onClick={() => window.location.reload()}
        >
          Reload page
        </button>
      )}
    </Pane>
  );
}

function SelectionTile({ selection }: { readonly selection: Selection }): ReactElement {
  return selection.kind === "pairing" ? <QrTile /> : <Tile {...selection.wallet} />;
}

function describeError(error: Error, selection: Selection): string {
  const wallet = selection.kind === "pairing" ? "The wallet" : selection.wallet.name;
  if (error instanceof JabatError) {
    switch (error.code) {
      case "rejected":
        return `${wallet} declined the connection.`;
      case "timeout":
        return "The request expired before a wallet answered.";
      case "relay_error":
        return "Could not reach the relay. Check your internet connection.";
      case "disconnected":
        return "The connection was lost before the wallet answered.";
    }
  }
  return selection.kind === "pairing"
    ? "Something went wrong while connecting."
    : `${wallet} could not connect. Check whether it is unlocked.`;
}
