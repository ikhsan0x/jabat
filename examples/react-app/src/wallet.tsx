/** A stand-in for a real wallet. It holds no keys, and its signatures are fake. */
import {
  openPairing,
  type Proposal,
  RpcError,
  RpcErrorCode,
  resumeWalletSession,
  type WalletRequest,
  type WalletSession,
  type WalletSessionOptions,
} from "@jabat/core";
import { type ReactElement, StrictMode, useCallback, useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import "@jabat/react/styles.css";
import "./page.css";
import { Scanner } from "./scanner.tsx";

const ADDRESS = "0xdE300000000000000000000000000000000000A1";
const FAKE_SIGNATURE = `0x${"de".repeat(65)}`;
/** A real wallet keeps this where it keeps its other secrets. */
const STORAGE_KEY = "jabat-demo-wallet";

/** The app opens this page with the pairing URI after the # when both are on one device. */
function takeUriFromAddress(): string | null {
  const uri = window.location.hash.slice(1);
  if (!uri.startsWith("jabat:")) return null;
  history.replaceState(null, "", window.location.pathname);
  return uri;
}

/** Shows the text of a message to sign, instead of its bytes. */
function describeParams({ method, params }: WalletRequest): string {
  const [message] = Array.isArray(params) ? params : [];
  if (method === "personal_sign" && typeof message === "string" && /^0x[0-9a-f]*$/.test(message)) {
    const bytes = (message.slice(2).match(/../g) ?? []).map((byte) => Number.parseInt(byte, 16));
    return new TextDecoder().decode(new Uint8Array(bytes));
  }
  return JSON.stringify(params, null, 2);
}

interface PendingRequest extends WalletRequest {
  answer(isApproved: boolean): void;
}

function Wallet(): ReactElement {
  const [uri, setUri] = useState("");
  const [proposal, setProposal] = useState<Proposal | null>(null);
  const [session, setSession] = useState<WalletSession | null>(null);
  const [request, setRequest] = useState<PendingRequest | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [isScanning, setIsScanning] = useState(false);
  const pending = useRef<PendingRequest | null>(null);
  const openRef = useRef<(link: string) => Promise<void>>(async () => {});

  const reset = (message: string): void => {
    localStorage.removeItem(STORAGE_KEY);
    setProposal(null);
    setSession(null);
    setRequest(null);
    setNotice(message);
  };

  const open = async (link: string): Promise<void> => {
    setIsScanning(false);
    setNotice("Contacting the app");
    try {
      const opened = await openPairing(link);
      opened.onDisconnect(() => reset("The app gave up on the connection."));
      setProposal(opened);
      setNotice(null);
      setUri("");
    } catch (error) {
      setNotice(error instanceof Error ? error.message : String(error));
    }
  };

  openRef.current = open;
  const handleScan = useCallback((link: string) => void openRef.current(link), []);

  /** Shows the request and waits for the decision. A newer request replaces an open one. */
  const askUser = (incoming: WalletRequest): Promise<string> =>
    new Promise((resolve, reject) => {
      pending.current?.answer(false);
      pending.current = {
        ...incoming,
        answer: (isApproved) => {
          pending.current = null;
          setRequest(null);
          setNotice(isApproved ? "Approved." : "Declined.");
          if (isApproved) resolve(FAKE_SIGNATURE);
          else reject(new RpcError(RpcErrorCode.UserRejected, "The user declined"));
        },
      };
      setRequest(pending.current);
      setNotice(null);
    });

  const options: WalletSessionOptions = {
    onRequest: askUser,
    onChange: (saved) => localStorage.setItem(STORAGE_KEY, saved),
  };

  const show = (opened: WalletSession): void => {
    opened.onDisconnect(() => reset("Disconnected from the app."));
    setSession(opened);
  };

  const approve = async (approved: Proposal): Promise<void> => {
    const accounts = approved.chains
      .filter((chain) => chain.startsWith("eip155:"))
      .map((chain) => `${chain}:${ADDRESS}`);
    try {
      show(await approved.approve({ accounts, ...options }));
      setProposal(null);
      setNotice("Go back to the app to continue.");
    } catch (error) {
      reset(error instanceof Error ? error.message : String(error));
    }
  };

  const reject = async (rejected: Proposal): Promise<void> => {
    await rejected.reject();
    reset("Rejected.");
  };

  // biome-ignore lint/correctness/useExhaustiveDependencies: Only for the first render.
  useEffect(() => {
    const link = takeUriFromAddress();
    if (link) void open(link);
    const saved = localStorage.getItem(STORAGE_KEY);
    if (!saved) return;
    try {
      const resumed = resumeWalletSession(saved, options);
      if (link) {
        // This demo keeps one session at a time, so the new one replaces the old.
        localStorage.removeItem(STORAGE_KEY);
        void resumed.disconnect();
        return;
      }
      show(resumed);
      return () => resumed.close();
    } catch {
      reset("The last session has expired.");
    }
  }, []);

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
            keys, and its signatures are fake.
          </p>
          {isScanning ? (
            <Scanner onScan={handleScan} />
          ) : (
            <button type="button" className="jabat-button" onClick={() => setIsScanning(true)}>
              Scan code
            </button>
          )}
        </>
      )}

      {!proposal && !session && (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void open(uri);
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
      )}

      {proposal && (
        <section>
          <h2>Connect to {proposal.metadata.name}?</h2>
          <p>
            It says it is {proposal.metadata.url}. This is not verified, so only continue if you
            just opened this app yourself.
          </p>
          <p>Chains: {proposal.chains.join(", ")}</p>
          <div className="choices">
            <button type="button" className="jabat-button" onClick={() => void approve(proposal)}>
              Connect
            </button>
            <button
              type="button"
              className="jabat-button jabat-secondary"
              onClick={() => void reject(proposal)}
            >
              Reject
            </button>
          </div>
        </section>
      )}

      {session && !request && (
        <p>Connected to {session.metadata.name}. Its requests appear here.</p>
      )}

      {request && (
        <section>
          <h2>{request.method}</h2>
          <p>On {request.chainId}</p>
          <pre>{describeParams(request)}</pre>
          <div className="choices">
            <button type="button" className="jabat-button" onClick={() => request.answer(true)}>
              Approve
            </button>
            <button
              type="button"
              className="jabat-button jabat-secondary"
              onClick={() => request.answer(false)}
            >
              Decline
            </button>
          </div>
        </section>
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
