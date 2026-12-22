/** A stand-in for a real wallet. It holds no keys, and its signatures are fake. */
import { RpcError } from "@jabat/core";
import { type ReactElement, StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "@jabat/react/styles.css";
import "./page.css";
import { useConnection } from "./connection.ts";
import { OpenLink, ProposalView, RequestView } from "./connection-views.tsx";

const ADDRESS = "0xdE300000000000000000000000000000000000A1";
const FAKE_SIGNATURE = `0x${"de".repeat(65)}`;

function Wallet(): ReactElement {
  const { proposal, session, request, notice, open, approve, reject } = useConnection({
    storageKey: "jabat-demo-wallet",
    sign: async ({ method }) => {
      if (method === "personal_sign") return FAKE_SIGNATURE;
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
            A stand-in for a real wallet, for trying <a href="/">the Jabat demo</a>. It holds no
            keys, and its signatures are fake. For one that really signs, see the{" "}
            <a href="/passkey.html">fingerprint wallet</a>.
          </p>
          <OpenLink onOpen={(uri) => void open(uri)} />
        </>
      )}

      {proposal && (
        <ProposalView
          proposal={proposal}
          onApprove={() => {
            const chains = proposal.chains.filter((chain) => chain.startsWith("eip155:"));
            void approve(chains.map((chain) => `${chain}:${ADDRESS}`));
          }}
          onReject={() => void reject()}
        />
      )}

      {session && !request && (
        <p>Connected to {session.metadata.name}. Its requests appear here.</p>
      )}
      {request && (
        <RequestView request={request} onAnswer={(isApproved) => void request.answer(isApproved)} />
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
