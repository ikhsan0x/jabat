import { type ExtensionWallet, JabatError } from "@jabat/core";
import { type ReactElement, useEffect, useRef, useState } from "react";
import { Dialog } from "./dialog.tsx";
import { CopyButton, FingerprintTile, Pane, QrTile, Row, SettingsButton, Tile } from "./parts.tsx";
import { useJabat, useJabatStore } from "./provider.tsx";
import { QrCode } from "./qr-code.tsx";
import { SignInDialog } from "./sign-in-pane.tsx";
import { ThemePicker } from "./theme-picker.tsx";
import { installAdvice, openInApp, type SuggestedWallet } from "./wallets/suggested-wallet.ts";
import { useSuggestedWallets } from "./wallets/use-suggested-wallets.ts";

export interface ConnectModalProps {
  readonly open: boolean;
  /** Called when the user closes the modal, and when they are connected and signed in. */
  readonly onClose: () => void;
}

/** Connects a wallet, and has the user sign in with it if the app wants that. */
export function ConnectModal({ open, onClose }: ConnectModalProps): ReactElement | null {
  const { status, signInStatus } = useJabat();
  const isConnected = status === "connected";
  const isDone = isConnected && (signInStatus === "signed-in" || signInStatus === "unavailable");

  useEffect(() => {
    if (open && isDone) onClose();
  }, [open, isDone, onClose]);

  if (!open || isDone) return null;
  return isConnected ? <SignInDialog onClose={onClose} /> : <ConnectDialog onClose={onClose} />;
}

/** What the detail pane is about. */
type Selection =
  | { readonly kind: "pairing" }
  | { readonly kind: "passkey" }
  | { readonly kind: "installed"; readonly wallet: ExtensionWallet }
  | { readonly kind: "suggested"; readonly wallet: SuggestedWallet };

const PAIRING: Selection = { kind: "pairing" };
const PASSKEY: Selection = { kind: "passkey" };

function ConnectDialog({ onClose }: { readonly onClose: () => void }): ReactElement {
  const { usesEthereum, theme } = useJabatStore();
  const { uri, wallet: connecting, passkeyWallet, wallets, error } = useJabat();
  const { connect, cancel, openPasskeyWallet } = useJabat();
  const suggestions = useSuggestedWallets(usesEthereum, wallets);
  const [selection, setSelection] = useState<Selection>(PAIRING);
  /** Narrow screens show either the list or the detail pane. Wide ones always show both. */
  const [isDetailOpen, setIsDetailOpen] = useState(false);
  /** The settings take the place of the detail pane. What goes on there does not stop for them. */
  const [areSettingsOpen, setAreSettingsOpen] = useState(false);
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

  useEffect(() => {
    // The pane comes long after the button, so take the focus along.
    if (areSettingsOpen) detailRef.current?.focus();
  }, [areSettingsOpen]);

  const showPairing = (): void => {
    setSelection(PAIRING);
    // The code of the passkey wallet is its own, and not for anyone else to scan.
    if (!uri || passkeyWallet) void connect();
  };

  const choose = (next: Selection): void => {
    setAreSettingsOpen(false);
    setIsDetailOpen(true);
    if (next.kind === "pairing") {
      showPairing();
      return;
    }
    setSelection(next);
    if (next.kind === "installed") void connect(next.wallet);
    else if (next.kind === "passkey") {
      if (passkeyWallet && uri) openPasskeyWallet();
      else void connect("passkey");
    }
    // Reading about another wallet means giving up on the one that is asking.
    else if (connecting) cancel();
  };

  return (
    <Dialog
      title="Connect a wallet"
      className={
        isDetailOpen || areSettingsOpen ? "jabat-connect jabat-detail-open" : "jabat-connect"
      }
      onClose={onClose}
      onBack={
        areSettingsOpen
          ? () => setAreSettingsOpen(false)
          : isDetailOpen
            ? () => {
                setIsDetailOpen(false);
                showPairing();
              }
            : undefined
      }
      end={
        theme.choices.length > 0 && (
          <SettingsButton
            isOpen={areSettingsOpen}
            onClick={() => setAreSettingsOpen(!areSettingsOpen)}
          />
        )
      }
    >
      <div ref={listRef} className="jabat-list">
        <WalletList
          installed={wallets}
          suggestions={suggestions}
          selection={areSettingsOpen ? null : selection}
          onChoose={choose}
        />
      </div>
      <section ref={detailRef} className="jabat-detail" aria-label="Details" tabIndex={-1}>
        {areSettingsOpen ? (
          <SettingsPane />
        ) : selection.kind === "suggested" ? (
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
              onClick={() => void connect(targetOf(selection))}
            >
              Try again
            </button>
          </Pane>
        ) : selection.kind === "installed" ? (
          <ApprovalPane wallet={selection.wallet} />
        ) : selection.kind === "passkey" ? (
          <PasskeyPane />
        ) : (
          <PairingPane uri={uri} />
        )}
      </section>
    </Dialog>
  );
}

/** Whether the wallet is a website, which nobody has to install. */
function isWebsite(wallet: ExtensionWallet): boolean {
  return "provider" in wallet && wallet.provider.isKisinode === true;
}

interface WalletListProps {
  readonly installed: readonly ExtensionWallet[];
  readonly suggestions: readonly SuggestedWallet[];
  /** What the detail pane shows, if it is about a wallet. */
  readonly selection: Selection | null;
  readonly onChoose: (selection: Selection) => void;
}

function WalletList({
  installed,
  suggestions,
  selection,
  onChoose,
}: WalletListProps): ReactElement {
  const { usesEthereum, usesSolana, config } = useJabatStore();
  const [query, setQuery] = useState("");
  const matches = ({ name }: { readonly name: string }): boolean =>
    name.toLowerCase().includes(query.trim().toLowerCase());
  const shownInstalled = installed.filter((wallet) => matches(wallet) && !isWebsite(wallet));
  const shownSuggestions = suggestions.filter(matches);
  const isEmpty = shownInstalled.length === 0 && shownSuggestions.length === 0;
  const toSuggestion = (wallet: SuggestedWallet, action: string): ReactElement => (
    <Row
      key={wallet.chromeId}
      tile={<Tile {...wallet} />}
      name={wallet.name}
      action={action}
      isSelected={selection?.kind === "suggested" && selection.wallet === wallet}
      onClick={() => onChoose({ kind: "suggested", wallet })}
    />
  );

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
        {config.passkeyWallet && (
          <Row
            tile={<FingerprintTile />}
            name="Fingerprint or face"
            note="Open or create a wallet"
            isSelected={selection?.kind === "passkey"}
            onClick={() => onChoose(PASSKEY)}
          />
        )}
        {installed.filter(isWebsite).map((wallet) => (
          <Row
            key={wallet.id}
            tile={<Tile {...wallet} />}
            name={wallet.name}
            note="Opens in a window"
            isSelected={selection?.kind === "installed" && selection.wallet.id === wallet.id}
            onClick={() => onChoose({ kind: "installed", wallet })}
          />
        ))}
        <Row
          tile={<QrTile />}
          name="Phone wallet"
          note="QR code or link"
          isSelected={selection?.kind === "pairing"}
          onClick={() => onChoose(PAIRING)}
        />
        <WalletGroup title="Installed" wallets={shownInstalled}>
          {(wallet) => (
            <Row
              key={wallet.id}
              tile={<Tile {...wallet} />}
              name={wallet.name}
              // Some extensions are there twice, once for each kind of chain.
              {...(usesEthereum && usesSolana && !("provider" in wallet) && { note: "Solana" })}
              isSelected={selection?.kind === "installed" && selection.wallet.id === wallet.id}
              onClick={() => onChoose({ kind: "installed", wallet })}
            />
          )}
        </WalletGroup>
        <WalletGroup title="Open in an app" wallets={shownSuggestions.filter(openInApp)}>
          {(wallet) => toSuggestion(wallet, "Open")}
        </WalletGroup>
        <WalletGroup
          title="More wallets"
          wallets={shownSuggestions.filter((wallet) => !openInApp(wallet))}
        >
          {(wallet) => toSuggestion(wallet, "Get")}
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

function SettingsPane(): ReactElement {
  return (
    <div className="jabat-pane jabat-settings">
      <div className="jabat-text">
        <h3>Theme</h3>
        <p>How this window looks to you.</p>
      </div>
      <ThemePicker />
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

function PasskeyPane(): ReactElement {
  const { uri, walletWindow, openPasskeyWallet } = useJabat();
  const { config } = useJabatStore();
  const isOpen = walletWindow === "opened";
  return (
    <Pane
      title={isOpen ? "Continue in the other window" : "Use your fingerprint"}
      text={
        isOpen
          ? `${config.passkeyWallet?.name} has opened. This page follows when you are done.`
          : "Your fingerprint, face or screen lock opens your wallet. If you have none, it creates one."
      }
      picture={<FingerprintTile />}
    >
      <button
        type="button"
        className={isOpen ? "jabat-button jabat-secondary" : "jabat-button"}
        disabled={!uri}
        onClick={() => openPasskeyWallet()}
      >
        {isOpen ? "Open it again" : "Continue"}
      </button>
    </Pane>
  );
}

function ApprovalPane({ wallet }: { readonly wallet: ExtensionWallet }): ReactElement {
  const { config } = useJabatStore();
  const { connect } = useJabat();
  if (isWebsite(wallet)) {
    return (
      <Pane
        title="Continue in the other window"
        text={`${wallet.name} has opened. If you have no wallet yet, you can create one there.`}
        picture={<Tile {...wallet} />}
      >
        <button
          type="button"
          className="jabat-button jabat-secondary"
          onClick={() => void connect(wallet)}
        >
          Open it again
        </button>
      </Pane>
    );
  }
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
  const appUrl = openInApp(wallet);
  if (appUrl) {
    return (
      <Pane
        title={`Open in ${wallet.name}`}
        text={`This page opens again inside the app. Connect there, and choose ${wallet.name}.`}
        picture={<Tile {...wallet} />}
      >
        <a className="jabat-button" href={appUrl} target="_blank" rel="noreferrer">
          Open {wallet.name}
        </a>
        <a className="jabat-button jabat-secondary" href={url} target="_blank" rel="noreferrer">
          {label}
        </a>
      </Pane>
    );
  }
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
  if (selection.kind === "pairing") return <QrTile />;
  return selection.kind === "passkey" ? <FingerprintTile /> : <Tile {...selection.wallet} />;
}

function targetOf(selection: Selection): ExtensionWallet | "passkey" | null {
  if (selection.kind === "passkey") return "passkey";
  return selection.kind === "installed" ? selection.wallet : null;
}

function describeError(error: Error, selection: Selection): string {
  const isExtension = selection.kind === "installed" || selection.kind === "suggested";
  const wallet = isExtension ? selection.wallet.name : "The wallet";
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
      case "blocked":
        return `Your browser blocked the window of ${wallet}. Try again, or allow windows for this page.`;
    }
  }
  return isExtension
    ? `${wallet} could not connect. Check whether it is unlocked.`
    : "Something went wrong while connecting.";
}
