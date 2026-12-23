/** What both demo wallets do in the same way: hold one connection to an app. */
import {
  type Capabilities,
  createSignInMessage,
  openPairing,
  type Proposal,
  RpcError,
  RpcErrorCode,
  resumeWalletSession,
  type SignInProof,
  type WalletRequest,
  type WalletSession,
  type WalletSessionOptions,
} from "@jabat/core";
import { useCallback, useEffect, useRef, useState } from "react";

export interface PendingRequest extends WalletRequest {
  /** Resolves to `true` once the app has the answer, or to `false` if the user has to try again. */
  answer(isApproved: boolean): Promise<boolean>;
}

export interface Connection {
  readonly proposal: Proposal | null;
  readonly session: WalletSession | null;
  readonly request: PendingRequest | null;
  readonly notice: string | null;
  open(uri: string): Promise<void>;
  /**
   * Shares the accounts, and signs in with the first one if the app asks for that. Returns whether
   * it worked.
   */
  approve(accounts: readonly string[], signMessage: SignMessage): Promise<boolean>;
  reject(): Promise<void>;
}

export type SignMessage = (message: string) => Promise<string>;

export interface ConnectionOptions {
  /** A real wallet keeps this where it keeps its other secrets. */
  readonly storageKey: string;
  readonly sign: (request: WalletRequest) => Promise<unknown>;
  /** What the wallet can do beyond the usual. The app gets it with the approval. */
  readonly capabilities?: Capabilities;
  /**
   * Lets go of the connection while nobody looks at the page. Otherwise a forgotten tab would take
   * the requests that the window in front is waiting for.
   */
  readonly isOnlyWhileVisible?: boolean;
}

/** The app opens this page with the pairing URI after the # when both are on one device. */
function takeUriFromAddress(): string | null {
  const uri = window.location.hash.slice(1);
  if (!uri.startsWith("jabat:")) return null;
  history.replaceState(null, "", window.location.pathname);
  return uri;
}

export function useConnection(options: ConnectionOptions): Connection {
  const { storageKey, capabilities, isOnlyWhileVisible = false } = options;
  const [proposal, setProposal] = useState<Proposal | null>(null);
  const [session, setSession] = useState<WalletSession | null>(null);
  const [request, setRequest] = useState<PendingRequest | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  /** The session that has a connection. The page can show one that has none right now. */
  const live = useRef<WalletSession | null>(null);
  const pending = useRef<PendingRequest | null>(null);
  const sign = useRef(options.sign);
  sign.current = options.sign;

  const reset = useCallback(
    (message: string | null): void => {
      localStorage.removeItem(storageKey);
      live.current = null;
      pending.current = null;
      setProposal(null);
      setSession(null);
      setRequest(null);
      setNotice(message);
    },
    [storageKey],
  );

  const open = useCallback(
    async (uri: string): Promise<void> => {
      // These demos keep one session at a time, so a new one replaces the old.
      void live.current?.disconnect();
      reset("Contacting the app");
      try {
        const opened = await openPairing(uri);
        opened.onDisconnect(() => reset("The app gave up on the connection."));
        setProposal(opened);
        setNotice(null);
      } catch (error) {
        setNotice(describe(error));
      }
    },
    [reset],
  );

  /** Shows the request and waits for the decision. A newer request replaces an open one. */
  const askUser = useCallback((incoming: WalletRequest): Promise<unknown> => {
    void pending.current?.answer(false);
    return new Promise((resolve, reject) => {
      const finish = async (message: string): Promise<true> => {
        if (pending.current === asked) pending.current = null;
        setRequest((shown) => (shown === asked ? null : shown));
        setNotice(message);
        await live.current?.idle();
        return true;
      };
      const asked: PendingRequest = {
        ...incoming,
        answer: async (isApproved) => {
          if (!isApproved) {
            reject(new RpcError(RpcErrorCode.UserRejected, "The user declined"));
            return finish("Declined.");
          }
          setNotice(null);
          try {
            resolve(await sign.current(incoming));
          } catch (error) {
            if (!(error instanceof RpcError)) {
              setNotice(describe(error));
              return false;
            }
            reject(error);
            return finish(error.message);
          }
          return finish("Approved.");
        },
      };
      pending.current = asked;
      setRequest(asked);
      setNotice(null);
    });
  }, []);

  const adopt = useCallback(
    (adopted: WalletSession): void => {
      live.current = adopted;
      adopted.onDisconnect(() => {
        if (live.current === adopted) reset("Disconnected from the app.");
      });
      setSession(adopted);
    },
    [reset],
  );

  const sessionOptions: WalletSessionOptions = {
    onRequest: askUser,
    onChange: (saved) => localStorage.setItem(storageKey, saved),
  };
  const latestOptions = useRef(sessionOptions);
  latestOptions.current = sessionOptions;

  const resume = useCallback((): void => {
    const saved = localStorage.getItem(storageKey);
    if (!saved || live.current) return;
    try {
      adopt(resumeWalletSession(saved, latestOptions.current));
    } catch {
      reset("The last session has expired.");
    }
  }, [storageKey, adopt, reset]);

  const approve: Connection["approve"] = async (accounts, signMessage) => {
    if (!proposal) return false;
    const [account = ""] = accounts;
    let signIn: SignInProof | null = null;
    if (proposal.signIn && isHonest(proposal)) {
      const message = createSignInMessage({ ...proposal.signIn, account });
      try {
        signIn = { message, signature: await signMessage(message) };
      } catch (error) {
        setNotice(describe(error));
        return false;
      }
    }
    try {
      const extras = { ...(signIn && { signIn }), ...(capabilities && { capabilities }) };
      adopt(await proposal.approve({ accounts, ...extras, ...sessionOptions }));
      setProposal(null);
      setNotice("Go back to the app to continue.");
      return true;
    } catch (error) {
      reset(describe(error));
      return false;
    }
  };

  const reject = async (): Promise<void> => {
    await proposal?.reject();
    reset("Rejected.");
  };

  useEffect(() => {
    const followAddress = (): void => {
      const uri = takeUriFromAddress();
      if (uri) void open(uri);
    };
    const handleVisibility = (): void => {
      if (document.visibilityState === "visible") resume();
      else if (!pending.current) letGo();
    };
    const letGo = (): void => {
      live.current?.close();
      live.current = null;
    };
    resume();
    followAddress();
    window.addEventListener("hashchange", followAddress);
    if (isOnlyWhileVisible) document.addEventListener("visibilitychange", handleVisibility);
    return () => {
      window.removeEventListener("hashchange", followAddress);
      document.removeEventListener("visibilitychange", handleVisibility);
      letGo();
    };
  }, [open, resume, isOnlyWhileVisible]);

  return { proposal, session, request, notice, open, approve, reject };
}

/** Whether the app wants the user to sign in to the website that it says it is, and nowhere else. */
export function isHonest({ signIn, metadata }: Proposal): boolean {
  return URL.canParse(metadata.url) && signIn?.domain === new URL(metadata.url).host;
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
