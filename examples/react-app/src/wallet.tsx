/** A stand-in for a real wallet. Its key is a throwaway, which signs messages but no transactions. */
import { KISINODE_CHAIN_ID, RpcError } from "@jabat/core";
import { type ReactElement, StrictMode } from "react";
import { createRoot } from "react-dom/client";
import type { Hex } from "viem";
import { generatePrivateKey, type PrivateKeyAccount, privateKeyToAccount } from "viem/accounts";
import "@jabat/react/styles.css";
import "./page.css";
import { useConnection } from "./connection.ts";
import { OpenLink, ProposalView, RequestView } from "./connection-views.tsx";

const KEY_NAME = "jabat-demo-wallet-key";

/** Returns the account of this browser. A real wallet never stores a key like this. */
function openAccount(): PrivateKeyAccount {
  const key = localStorage.getItem(KEY_NAME) ?? generatePrivateKey();
  localStorage.setItem(KEY_NAME, key);
  return privateKeyToAccount(key as Hex);
}

const account = openAccount();

function Wallet(): ReactElement {
  const { proposal, session, request, notice, open, approve, reject } = useConnection({
    storageKey: "jabat-demo-wallet",
    sign: async ({ method, params }) => {
      const [raw] = Array.isArray(params) ? params : [];
      if (method === "personal_sign") return account.signMessage({ message: { raw } });
      throw new RpcError(4200, `This demo wallet does not support ${method}`);
    },
  });
  return (
    <main>
      <header>
        <h1>Demo wallet</h1>
        {session && (
          <button
            type="button"
            className="jabat-button jabat-secondary"
            onClick={() => void session.disconnect()}
          >
            Disconnect
          </button>
        )}
      </header>

      {!proposal && !session && (
        <>
          <p>
            A stand-in for a real wallet, for trying <a href="/demo.html">the Jabat demo</a>. Its
            key is a throwaway that signs messages, but no transactions. For one that does, see the{" "}
            <a href="/passkey.html">fingerprint wallet</a>.
          </p>
          <OpenLink onOpen={(uri) => void open(uri)} />
        </>
      )}

      {proposal && (
        <ProposalView
          proposal={proposal}
          onApprove={() => {
            // Accounts of Kisinode have another kind of key, so this address is nobody's there.
            const chains = proposal.chains.filter(
              (chain) => chain.startsWith("eip155:") && chain !== KISINODE_CHAIN_ID,
            );
            void approve(
              chains.map((chain) => `${chain}:${account.address}`),
              (message) => account.signMessage({ message }),
            );
          }}
          onReject={() => void reject()}
        />
      )}

      {session && !request && (
        <p>Connected to {session.metadata.name}. Its requests appear here.</p>
      )}
      {request && (
        <RequestView
          appUrl={session?.metadata.url ?? ""}
          request={request}
          onAnswer={(isApproved) => void request.answer(isApproved)}
        />
      )}
      <output>{notice}</output>
    </main>
  );
}

const root = document.getElementById("root");
if (root) {
  createRoot(root).render(
    <StrictMode>
      <Wallet />
    </StrictMode>,
  );
}
