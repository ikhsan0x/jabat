import { KISINODE_CHAIN_ID } from "@jabat/core";
import { ConnectButton, type JabatConfig, JabatProvider, useJabat } from "@jabat/react";
import { type ReactElement, StrictMode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import "@jabat/react/styles.css";
import "./page.css";
import { networks } from "./networks.ts";
import { RELAY_URL } from "./relay.ts";
import { signIn } from "./sign-in.ts";

const config: JabatConfig = {
  relayUrl: RELAY_URL,
  metadata: {
    name: "Jabat demo",
    url: window.location.origin,
    icon: `${window.location.origin}/app.svg`,
  },
  // The third one is Sepolia, a test network. The fingerprint wallet uses only that. The last one is
  // Kisinode, which has a wallet of its own.
  chains: ["eip155:1", "eip155:10", "eip155:11155111", KISINODE_CHAIN_ID],
  networks,
  signIn,
  passkeyWallet: { name: "Fingerprint wallet", url: "/passkey.html" },
};

/** No installed app opens `jabat:` links yet, so this hands them to the demo wallet. */
function useDemoWalletForLinks(): void {
  useEffect(() => {
    const handleClick = (event: MouseEvent): void => {
      const link = (event.target as Element).closest('a[href^="jabat:"]');
      if (!link) return;
      event.preventDefault();
      // The part after the # stays in the browser, which matters because the URI is a secret.
      window.open(`/wallet.html#${link.getAttribute("href")}`, "_blank", "noopener");
    };
    document.addEventListener("click", handleClick);
    return () => document.removeEventListener("click", handleClick);
  }, []);
}

function App(): ReactElement {
  const { status } = useJabat();
  useDemoWalletForLinks();
  return (
    <main>
      <header>
        <h1>
          <img src="/app.svg" alt="" width="32" height="32" />
          Jabat demo
        </h1>
        <ConnectButton />
      </header>
      {status === "connected" ? (
        <>
          <Membership />
          <SignMessage />
          <SendTransaction />
        </>
      ) : (
        <Instructions />
      )}
      <footer>
        <span>
          <a href="https://jabat.kevincode.space/docs/">Documentation</a> ·{" "}
          <a href="https://jabat.kevincode.space/vanilla/">Without React</a> ·{" "}
          <a href="https://github.com/ikhsan0x/jabat">Source code</a>
        </span>
        <span>
          <a href="https://jabat.kevincode.space/terms">Terms of Service</a> ·{" "}
          <a href="https://jabat.kevincode.space/privacy">Privacy Policy</a>
        </span>
        <span>Experimental and not audited. Do not use it with real funds.</span>
      </footer>
    </main>
  );
}

function Instructions(): ReactElement {
  const walletAddress = `${window.location.host}/wallet.html`;
  return (
    <>
      <p>
        Jabat connects crypto wallets to apps. Connect one here and sign a message. Signing a
        message moves no money.
      </p>
      <dl>
        <dt>With your fingerprint</dt>
        <dd>
          Choose <b>Connect wallet</b> and <b>Fingerprint or face</b>. You get a wallet for a test
          network, without installing anything.
        </dd>
        <dt>With a phone and a computer</dt>
        <dd>
          Open <a href="/wallet.html">{walletAddress}</a> on your phone. That is the demo wallet.
          Then choose <b>Connect wallet</b> on the computer, and scan the code.
        </dd>
        <dt>With one phone</dt>
        <dd>
          Choose <b>Connect wallet</b>, <b>Phone wallet</b> and <b>Open in wallet</b>. Come back to
          this tab when you have approved. Or pick a wallet under <b>Open in an app</b>, such as
          MetaMask, and connect inside its app.
        </dd>
        <dt>With a browser extension</dt>
        <dd>
          Choose <b>Connect wallet</b> and pick your wallet, such as MetaMask or Rabby.
        </dd>
        <dt>On Kisinode</dt>
        <dd>
          Choose <b>Connect wallet</b> and <b>Kisinode</b>. This test network has post-quantum
          signatures and a wallet of its own, which opens in a window.
        </dd>
      </dl>
    </>
  );
}

/** What only somebody who signed in can do. */
function Membership(): ReactElement {
  const { signInStatus, signOut } = useJabat();
  if (signInStatus !== "signed-in") {
    return (
      <p>
        You are connected, but not signed in. An app that keeps something for you needs to know that
        the account is yours. Open your account and choose <b>Sign in</b> to prove it.
      </p>
    );
  }
  return (
    <section>
      <p>You are signed in. The server of this demo has checked that the account is yours.</p>
      <button type="button" className="jabat-button jabat-secondary" onClick={signOut}>
        Sign out
      </button>
    </section>
  );
}

function SignMessage(): ReactElement {
  const { session, chainId, address } = useJabat();
  const [message, setMessage] = useState("Hello from Jabat");
  const [outcome, setOutcome] = useState<string | null>(null);
  const [isWaiting, setIsWaiting] = useState(false);

  const sign = async (): Promise<void> => {
    if (!session || !chainId) return;
    const bytes = new TextEncoder().encode(message);
    const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
    setIsWaiting(true);
    setOutcome("Waiting for the wallet");
    try {
      const signature = await session.request({
        chainId,
        method: "personal_sign",
        params: [`0x${hex}`, address],
      });
      setOutcome(`Signature: ${signature}`);
    } catch (error) {
      setOutcome(`Not signed: ${error instanceof Error ? error.message : error}`);
    } finally {
      setIsWaiting(false);
    }
  };

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        void sign();
      }}
    >
      <label htmlFor="message">Message</label>
      <input id="message" value={message} onChange={(event) => setMessage(event.target.value)} />
      <button type="submit" className="jabat-button" disabled={isWaiting}>
        Sign message
      </button>
      <output>{outcome}</output>
    </form>
  );
}

/** The test networks, and where their currency is free. */
const FAUCETS: Readonly<Record<string, { name: string; symbol: string; url: string }>> = {
  "eip155:11155111": { name: "Sepolia", symbol: "ETH", url: "https://sepolia-faucet.pk910.de" },
  [KISINODE_CHAIN_ID]: {
    name: "Kisinode",
    symbol: "KISI",
    url: "https://faucet.kevincode.space",
  },
};

/** Sends nothing to the user's own account, which only costs the fee, and only on a test network. */
function SendTransaction(): ReactElement | null {
  const { chainId, address, sendCalls } = useJabat();
  const [outcome, setOutcome] = useState<string | null>(null);
  const [isWaiting, setIsWaiting] = useState(false);
  const faucet = FAUCETS[chainId ?? ""];
  if (!faucet) return null;

  const send = async (count: number): Promise<void> => {
    setIsWaiting(true);
    setOutcome("Waiting for the wallet");
    try {
      await sendCalls(Array(count).fill({ to: address }));
      setOutcome("Sent. Open your account to follow it.");
    } catch (error) {
      setOutcome(`Not sent: ${error instanceof Error ? error.message : error}`);
    } finally {
      setIsWaiting(false);
    }
  };

  return (
    <section>
      <p>
        On {faucet.name} you can also send a transaction, or two with one approval if your wallet
        allows that. They move nothing, but the fee takes some{" "}
        <a href={faucet.url} target="_blank" rel="noreferrer">
          free test {faucet.symbol}
        </a>
        .
      </p>
      <div className="choices">
        <button
          type="button"
          className="jabat-button jabat-secondary"
          disabled={isWaiting}
          onClick={() => void send(1)}
        >
          Send a test transaction
        </button>
        <button
          type="button"
          className="jabat-button jabat-secondary"
          disabled={isWaiting}
          onClick={() => void send(2)}
        >
          Send two at once
        </button>
      </div>
      <output>{outcome}</output>
    </section>
  );
}

const root = document.getElementById("root");
if (root) {
  createRoot(root).render(
    <StrictMode>
      <JabatProvider config={config}>
        <App />
      </JabatProvider>
    </StrictMode>,
  );
}
