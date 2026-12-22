import { ConnectButton, type JabatConfig, JabatProvider, useJabat } from "@jabat/react";
import { type ReactElement, StrictMode, useState } from "react";
import { createRoot } from "react-dom/client";
import "@jabat/react/styles.css";
import "./page.css";

const config: JabatConfig = {
  relayUrl: "ws://localhost:8787",
  metadata: { name: "Jabat example app", url: window.location.origin },
  chains: ["eip155:1", "eip155:10"],
};

function App(): ReactElement {
  const { status } = useJabat();
  return (
    <main>
      <header>
        <h1>Example app</h1>
        <ConnectButton />
      </header>
      {status === "connected" ? (
        <SignMessage />
      ) : (
        <p>
          Connect a wallet to sign a message. No Jabat wallet yet? Open the{" "}
          <a href="/wallet.html" target="_blank" rel="noreferrer">
            demo wallet
          </a>{" "}
          in another tab, then paste the link from the connect window.
        </p>
      )}
    </main>
  );
}

function SignMessage(): ReactElement {
  const { session, accounts } = useJabat();
  const [message, setMessage] = useState("Hello from Jabat");
  const [outcome, setOutcome] = useState<string | null>(null);
  const [isWaiting, setIsWaiting] = useState(false);

  const sign = async (): Promise<void> => {
    const [namespace, reference, address] = (accounts[0] ?? "").split(":");
    const bytes = new TextEncoder().encode(message);
    const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
    setIsWaiting(true);
    setOutcome("Waiting for the wallet");
    try {
      const signature = await session?.request({
        chainId: `${namespace}:${reference}`,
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
