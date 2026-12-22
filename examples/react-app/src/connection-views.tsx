/** The parts of a wallet that deal with apps. Both demo wallets show them. */
import type { Proposal, WalletRequest } from "@jabat/core";
import { type ReactElement, type ReactNode, useCallback, useRef, useState } from "react";
import type { PendingRequest } from "./connection.ts";
import { Scanner } from "./scanner.tsx";

/** Shows the text of a message to sign, instead of its bytes. */
function describeParams({ method, params }: WalletRequest): string {
  const [message] = Array.isArray(params) ? params : [];
  if (method === "personal_sign" && typeof message === "string" && /^0x[0-9a-f]*$/.test(message)) {
    const bytes = (message.slice(2).match(/../g) ?? []).map((byte) => Number.parseInt(byte, 16));
    return new TextDecoder().decode(new Uint8Array(bytes));
  }
  if (method === "eth_sendTransaction" && typeof message === "object" && message !== null) {
    const { to, value = "0x0", data } = message as Record<string, string>;
    const lines = [`To ${to}`, `Amount ${BigInt(value ?? 0)} wei`];
    return (data ? [...lines, `Data ${data}`] : lines).join("\n");
  }
  return JSON.stringify(params, null, 2);
}

/** Lets the user scan the code of an app, or paste its link. */
export function OpenLink({ onOpen }: { readonly onOpen: (uri: string) => void }): ReactElement {
  const [uri, setUri] = useState("");
  const [isScanning, setIsScanning] = useState(false);
  const openRef = useRef(onOpen);
  openRef.current = onOpen;
  const handleScan = useCallback((link: string) => openRef.current(link), []);
  return (
    <>
      {isScanning ? (
        <Scanner onScan={handleScan} />
      ) : (
        <button type="button" className="jabat-button" onClick={() => setIsScanning(true)}>
          Scan code
        </button>
      )}
      <form
        onSubmit={(event) => {
          event.preventDefault();
          onOpen(uri);
        }}
      >
        <label htmlFor="uri">Or paste a pairing link</label>
        <input
          id="uri"
          value={uri}
          placeholder="jabat:…"
          autoComplete="off"
          onChange={(event) => setUri(event.target.value)}
        />
        <button type="submit" className="jabat-button jabat-secondary" disabled={!uri}>
          Open link
        </button>
      </form>
    </>
  );
}

interface ProposalViewProps {
  readonly proposal: Proposal;
  readonly isBusy?: boolean;
  readonly onApprove: () => void;
  readonly onReject: () => void;
  readonly children?: ReactNode;
}

export function ProposalView(props: ProposalViewProps): ReactElement {
  const { proposal, isBusy = false, onApprove, onReject, children } = props;
  return (
    <section>
      <h2>Connect to {proposal.metadata.name}?</h2>
      <p>
        It says it is {proposal.metadata.url}. This is not verified, so only continue if you just
        opened this app yourself.
      </p>
      {children ?? <p>Chains: {proposal.chains.join(", ")}</p>}
      <div className="choices">
        <button type="button" className="jabat-button" disabled={isBusy} onClick={onApprove}>
          Connect
        </button>
        <button type="button" className="jabat-button jabat-secondary" onClick={onReject}>
          Reject
        </button>
      </div>
    </section>
  );
}

interface RequestViewProps {
  readonly request: PendingRequest;
  readonly isBusy?: boolean;
  readonly onAnswer: (isApproved: boolean) => void;
}

export function RequestView({ request, isBusy = false, onAnswer }: RequestViewProps): ReactElement {
  return (
    <section>
      <h2>{request.method}</h2>
      <p>On {request.chainId}</p>
      <pre>{describeParams(request)}</pre>
      <div className="choices">
        <button
          type="button"
          className="jabat-button"
          disabled={isBusy}
          onClick={() => onAnswer(true)}
        >
          Approve
        </button>
        <button
          type="button"
          className="jabat-button jabat-secondary"
          onClick={() => onAnswer(false)}
        >
          Decline
        </button>
      </div>
    </section>
  );
}
