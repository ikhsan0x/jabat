/** The parts of a wallet that deal with apps. Both demo wallets show them. */
import type { Proposal, WalletRequest } from "@jabat/core";
import { parseSignInMessage } from "@jabat/core/sign-in";
import { type ReactElement, type ReactNode, useCallback, useRef, useState } from "react";
import { isHonest, type PendingRequest } from "./connection.ts";
import { useExplanation } from "./explain.ts";
import { Scanner } from "./scanner.tsx";

/** Shows the text of a message to sign, instead of its bytes. */
function describeParams({ method, params }: WalletRequest): string {
  const [message] = Array.isArray(params) ? params : [];
  if (method === "personal_sign" && typeof message === "string" && /^0x[0-9a-f]*$/.test(message)) {
    const bytes = (message.slice(2).match(/../g) ?? []).map((byte) => Number.parseInt(byte, 16));
    return new TextDecoder().decode(new Uint8Array(bytes));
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
      {proposal.signIn &&
        (isHonest(proposal) ? (
          <p>You also sign in to {proposal.signIn.domain}, which moves no money.</p>
        ) : (
          <p>
            It also wants you to sign in to {proposal.signIn.domain}, which is another website. This
            wallet does not do that.
          </p>
        ))}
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
  /** Where the app says it is. */
  readonly appUrl: string;
  readonly request: PendingRequest;
  readonly isBusy?: boolean;
  readonly onAnswer: (isApproved: boolean) => void;
}

export function RequestView(props: RequestViewProps): ReactElement {
  const { appUrl, request, isBusy = false, onAnswer } = props;
  const steps = useExplanation(request);
  const text = describeParams(request);
  const signIn = request.method === "personal_sign" ? parseSignInMessage(text) : null;
  const [first] = steps ?? [];
  const isBatch = steps && steps.length > 1;
  return (
    <section>
      <h2>
        {signIn
          ? `Sign in to ${signIn.domain}?`
          : isBatch
            ? `Do these ${steps.length} things?`
            : first
              ? `${first.title}?`
              : request.method}
      </h2>
      <p>On {request.chainId}</p>
      {signIn && signIn.domain !== hostOf(appUrl) && (
        <p role="alert">
          You are connected to {appUrl}, which is another website. It could use your signature to
          get into your account at {signIn.domain}. Decline this.
        </p>
      )}
      {steps ? (
        steps.map(({ title, facts, warning }, index) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: The steps never change their order.
          <div key={index} className="step">
            {isBatch && (
              <h3>
                {index + 1}. {title}
              </h3>
            )}
            <pre>{facts.join("\n")}</pre>
            {warning && <p role="alert">{warning}</p>}
          </div>
        ))
      ) : (
        <pre>{text}</pre>
      )}
      {isBatch && isBusy && <p>Sending one after the other. Keep this window open.</p>}
      <div className="choices">
        <button
          type="button"
          className="jabat-button"
          disabled={isBusy || steps === undefined}
          onClick={() => onAnswer(true)}
        >
          Approve
        </button>
        <button
          type="button"
          className="jabat-button jabat-secondary"
          // It is too late to decline what is on its way.
          disabled={isBusy}
          onClick={() => onAnswer(false)}
        >
          Decline
        </button>
      </div>
    </section>
  );
}

function hostOf(url: string): string | null {
  return URL.canParse(url) ? new URL(url).host : null;
}
