import { type InjectedWallet, JabatError } from "@jabat/core";
import { type ReactElement, useEffect, useState } from "react";
import { Dialog } from "./dialog.tsx";
import { useJabat } from "./provider.tsx";
import { QrCode } from "./qr-code.tsx";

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

function ConnectDialog({ onClose }: { readonly onClose: () => void }): ReactElement {
  const { status, uri, wallet, wallets, error, connect, cancel } = useJabat();

  useEffect(() => {
    void connect();
    return cancel;
  }, [connect, cancel]);

  if (error) {
    return (
      <Dialog title="Connect a wallet" onClose={onClose}>
        <div className="jabat-notice" role="alert">
          <p>{describeError(error)}</p>
          <button type="button" className="jabat-button" onClick={() => void connect()}>
            Try again
          </button>
        </div>
      </Dialog>
    );
  }

  if (status === "connecting" && wallet) {
    return (
      <Dialog title="Connect a wallet" onClose={onClose}>
        <div className="jabat-notice" role="status">
          <WalletIcon wallet={wallet} />
          <p>Approve the connection in {wallet.name}.</p>
          <button
            type="button"
            className="jabat-button jabat-secondary"
            onClick={() => void connect()}
          >
            Use another wallet
          </button>
        </div>
      </Dialog>
    );
  }

  return (
    <Dialog title="Connect a wallet" onClose={onClose}>
      {wallets.length > 0 && (
        <section>
          <h3>In this browser</h3>
          <ul className="jabat-wallets">
            {wallets.map((item) => (
              <li key={item.id}>
                <button type="button" onClick={() => void connect(item)}>
                  <WalletIcon wallet={item} />
                  {item.name}
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
      <section className="jabat-pair">
        <h3>With a Jabat wallet</h3>
        <div className="jabat-qr" aria-busy={!uri}>
          {uri && <QrCode value={uri} label="QR code to connect a wallet" />}
        </div>
        <p className="jabat-hint">Scan this code with a wallet that supports Jabat.</p>
        <div className="jabat-actions">
          {uri && (
            <a className="jabat-button jabat-touch-only" href={uri}>
              Open in wallet
            </a>
          )}
          <CopyButton value={uri} />
        </div>
      </section>
    </Dialog>
  );
}

function WalletIcon({ wallet }: { readonly wallet: InjectedWallet }): ReactElement {
  // Only ever an <img>: the icon comes from the extension and could be an SVG with scripts.
  return wallet.icon ? (
    <img className="jabat-icon" src={wallet.icon} alt="" />
  ) : (
    <span className="jabat-icon" aria-hidden="true">
      {wallet.name.slice(0, 1)}
    </span>
  );
}

function CopyButton({ value }: { readonly value: string | null }): ReactElement {
  const [result, setResult] = useState<"copied" | "failed" | null>(null);

  useEffect(() => {
    if (!result) return;
    const timer = setTimeout(() => setResult(null), 2_000);
    return () => clearTimeout(timer);
  }, [result]);

  const copy = async (): Promise<void> => {
    try {
      await navigator.clipboard.writeText(value ?? "");
      setResult("copied");
    } catch {
      setResult("failed");
    }
  };

  return (
    <button
      type="button"
      className="jabat-button jabat-secondary"
      disabled={!value}
      onClick={() => void copy()}
    >
      <span aria-live="polite">
        {result === "copied" ? "Link copied" : result === "failed" ? "Could not copy" : "Copy link"}
      </span>
    </button>
  );
}

function describeError(error: Error): string {
  if (error instanceof JabatError) {
    switch (error.code) {
      case "rejected":
        return "The wallet declined the connection.";
      case "timeout":
        return "The request expired before a wallet answered.";
      case "relay_error":
        return "Could not reach the relay. Check your internet connection and try again.";
      case "disconnected":
        return "The connection was lost before the wallet answered.";
    }
  }
  return "Something went wrong while connecting.";
}
