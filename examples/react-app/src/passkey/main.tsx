/**
 * A wallet that opens with a fingerprint. Its keys and signatures are real, but it only connects to
 * a test network. A real wallet needs a domain of its own, where no app runs.
 */
import { RpcError } from "@jabat/core";
import { completeGoogleSignIn, takeMovedVault } from "@jabat/passkey";
import type { PasskeyWalletPage } from "@jabat/react";
import { type ReactElement, StrictMode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import type { HDAccount } from "viem/accounts";
import "@jabat/react/styles.css";
import "../page.css";
import { isHonest, useConnection } from "../connection.ts";
import { OpenLink, ProposalView, RequestView } from "../connection-views.tsx";
import { isBackedUp } from "./device.ts";
import { ManagePage, Overview } from "./manage.tsx";
import { capabilities, signRequest, TEST_CHAIN } from "./signer.ts";
import { explain, shorten, useFingerprintWallet } from "./use-wallet.ts";
import { Welcome } from "./welcome.tsx";

const PAGES: readonly string[] = ["backup", "phrase", "passkeys"] satisfies PasskeyWalletPage[];

/** Returns what an app opened this window for, if it says so after the #. */
function takePurpose(): PasskeyWalletPage | "request" | null {
  const purpose = window.location.hash.slice(1);
  if (purpose !== "request" && !PAGES.includes(purpose)) return null;
  history.replaceState(null, "", window.location.pathname);
  return purpose as PasskeyWalletPage | "request";
}

/** Goes back to the app, if that is where the window came from. */
function closeWindow(): void {
  if (window.name === "jabat-wallet") window.close();
}

const movedVault = takeMovedVault();

function Wallet(): ReactElement {
  const wallet = useFingerprintWallet();
  const { record } = wallet;
  const [isSigning, setIsSigning] = useState(false);
  const [page, setPage] = useState<PasskeyWalletPage | null>(null);
  const [isExpected, setIsExpected] = useState(false);

  /** Asks for the fingerprint, and has the account sign something. */
  const signWith = async <T,>(task: (account: HDAccount) => Promise<T>): Promise<T> => {
    setIsSigning(true);
    try {
      return await wallet.unlock((_, account) => task(account));
    } catch (error) {
      throw error instanceof RpcError ? error : new Error(explain(error));
    } finally {
      setIsSigning(false);
    }
  };
  const connection = useConnection({
    storageKey: "jabat-passkey-session",
    sign: (asked) => signWith((account) => signRequest(account, asked)),
    capabilities,
    isOnlyWhileVisible: true,
  });
  const { proposal, session, request, notice } = connection;

  useEffect(() => {
    const follow = (): void => {
      const purpose = takePurpose();
      if (!purpose) return;
      setIsExpected(purpose === "request");
      setPage(purpose === "request" ? null : purpose);
    };
    follow();
    window.addEventListener("hashchange", follow);
    return () => window.removeEventListener("hashchange", follow);
  }, []);

  /** Connecting takes a fingerprint, either to sign in or else once for each visit. */
  const connect = async (): Promise<void> => {
    if (!record || !proposal) return;
    const isProven = wallet.isUnlocked || isHonest(proposal);
    if (!isProven && !(await wallet.run(() => wallet.unlock(() => true)))) return;
    const isConnected = await connection.approve([`${TEST_CHAIN}:${record.address}`], (message) =>
      signWith((account) => account.signMessage({ message })),
    );
    if (isConnected && isBackedUp(record)) closeWindow();
  };

  const answer = async (isApproved: boolean): Promise<void> => {
    if (!(await request?.answer(isApproved))) return;
    setIsExpected(false);
    closeWindow();
  };

  return (
    <main>
      <header>
        <h1>Fingerprint wallet</h1>
        <span className="badge">Test network</span>
      </header>

      {!record ? (
        <>
          {proposal && <p>{proposal.metadata.name} wants to connect. Open your wallet first.</p>}
          <Welcome wallet={wallet} movedVault={movedVault} />
        </>
      ) : request ? (
        <RequestView
          appUrl={session?.metadata.url ?? ""}
          request={request}
          isBusy={isSigning}
          onAnswer={(isApproved) => void answer(isApproved)}
        />
      ) : proposal ? (
        <ProposalView
          proposal={proposal}
          isBusy={wallet.isBusy || isSigning || !proposal.chains.includes(TEST_CHAIN)}
          onApprove={() => void connect()}
          onReject={() => void connection.reject().then(closeWindow)}
        >
          <p>
            {proposal.chains.includes(TEST_CHAIN)
              ? `It will see your address ${shorten(record.address)} on the Sepolia test network.`
              : "It does not use the Sepolia test network, and this demo connects to no other."}
          </p>
        </ProposalView>
      ) : page ? (
        <ManagePage wallet={wallet} record={record} page={page} onClose={() => setPage(null)} />
      ) : (
        <>
          <code className="address">{record.address}</code>
          {isExpected && (
            <p>Waiting for the app. If nothing appears, look for another window of this wallet.</p>
          )}
          <Overview record={record} onOpen={setPage} />
          {session ? (
            <section>
              <p>Connected to {session.metadata.name}.</p>
              <button
                type="button"
                className="jabat-button jabat-secondary"
                onClick={() => void session.disconnect()}
              >
                Disconnect
              </button>
            </section>
          ) : (
            <OpenLink onOpen={(uri) => void connection.open(uri)} />
          )}
        </>
      )}
      <output>{wallet.problem ?? (page ? null : notice)}</output>
      <footer>
        <span>Experimental and not audited. Never send real funds to this wallet.</span>
      </footer>
    </main>
  );
}

const root = document.getElementById("root");
// Google sends its answer to this page as well, in a window that closes itself.
if (root && !completeGoogleSignIn()) {
  createRoot(root).render(
    <StrictMode>
      <Wallet />
    </StrictMode>,
  );
}
