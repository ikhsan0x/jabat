import { bytesToHex, hexToBytes } from "@noble/hashes/utils.js";
import type { Capabilities } from "./calls.ts";
import {
  derivePairingKeys,
  deriveSessionSecret,
  generateKeyPair,
  randomId,
  randomSecret,
} from "./crypto.ts";
import { JabatError, type JabatErrorCode, RpcError } from "./errors.ts";
import { Link } from "./link.ts";
import {
  type AppMetadata,
  chainOf,
  isChainId,
  type PairingMessage,
  parsePairingMessage,
  type SessionMessage,
} from "./messages.ts";
import { MAX_TTL_SECONDS } from "./protocol.ts";
import {
  MAX_LIFETIME_SECONDS,
  parseAppRecord,
  type SessionRecord,
  serializeRecord,
} from "./saved-session.ts";
import {
  DEFAULT_REQUEST_TIMEOUT_MS,
  type RequestOptions,
  type Session,
  type WalletRequest,
} from "./session.ts";
import { SessionLink } from "./session-link.ts";
import {
  createSignInMessage,
  isSignInRequest,
  type SignInProof,
  type SignInRequest,
} from "./sign-in.ts";
import { type ConnectTransport, WebSocketTransport } from "./transport.ts";
import { assertRelayUrl, formatPairingUri } from "./uri.ts";

const DEFAULT_APPROVAL_TIMEOUT_MS = 5 * 60_000;

export interface CreatePairingOptions {
  readonly relayUrl: string;
  readonly metadata: AppMetadata;
  /** CAIP-2 ids of the chains the app asks for, such as `eip155:1`. */
  readonly chains: readonly string[];
  /**
   * Lets the user sign in together with connecting, if the wallet can. Look at
   * {@link AppSession.signIn} afterwards.
   */
  readonly signIn?: SignInRequest;
  /** How long the wallet has to approve. Defaults to five minutes. */
  readonly timeoutMs?: number;
  readonly connectTransport?: ConnectTransport;
}

export interface Pairing {
  /** Show it as a QR code or open it as a deep link. Never log or store it. */
  readonly uri: string;
  /** Resolves when the wallet approves, and rejects with a {@link JabatError} otherwise. */
  readonly approval: Promise<AppSession>;
  /** Gives up waiting. Has no effect once the pairing was approved. */
  cancel(): void;
}

/** Starts a pairing on the app side. */
export async function createPairing(options: CreatePairingOptions): Promise<Pairing> {
  const { relayUrl, metadata, signIn, timeoutMs = DEFAULT_APPROVAL_TIMEOUT_MS } = options;
  const { connectTransport = WebSocketTransport.connect } = options;
  const chains = [...options.chains];
  assertRelayUrl(relayUrl);
  if (chains.length === 0 || !chains.every(isChainId)) {
    throw new JabatError("invalid_argument", "chains must be a non-empty list of CAIP-2 ids");
  }
  if (signIn && !isSignInRequest(signIn)) {
    throw new JabatError("invalid_argument", "signIn has a field that is not allowed");
  }

  const own = generateKeyPair();
  const secret = randomSecret();
  const ttl = Math.ceil(timeoutMs / 1000);

  let isSettled = false;
  let resolveApproval: (session: AppSession) => void;
  let rejectApproval: (error: JabatError) => void;
  const approval = new Promise<AppSession>((resolve, reject) => {
    resolveApproval = resolve;
    rejectApproval = reject;
  });
  // Callers that only use `cancel` must not trigger an unhandled rejection.
  approval.catch(() => {});

  /** The first decision counts. Any other wallet that has the URI open learns that it is over. */
  const settle = (outcome: () => void): void => {
    if (isSettled) return;
    isSettled = true;
    clearTimeout(timer);
    outcome();
    void link.end({ type: "cancel" } satisfies PairingMessage, ttl);
  };
  const fail = (code: JabatErrorCode, message: string): void => {
    settle(() => rejectApproval(new JabatError(code, message)));
  };

  const handleAnswer = (value: unknown, confirm: () => void): void => {
    const answer = parsePairingMessage(value);
    if (answer?.type === "reject") {
      confirm();
      fail("rejected", "The wallet rejected the connection");
    } else if (answer?.type === "approve") {
      confirm();
      const { accounts, lifetime, capabilities } = answer;
      if (!accounts.every((account) => chains.includes(chainOf(account) ?? ""))) {
        fail("protocol_error", "The wallet approved accounts on chains that were not requested");
        return;
      }
      let sessionSecret: Uint8Array;
      try {
        sessionSecret = deriveSessionSecret("app", own, hexToBytes(answer.publicKey), secret);
      } catch {
        fail("protocol_error", "The wallet sent an invalid key");
        return;
      }
      settle(() => {
        const expiresAt = Date.now() + Math.min(lifetime, MAX_LIFETIME_SECONDS) * 1000;
        const record = {
          relayUrl,
          secret: sessionSecret,
          accounts,
          expiresAt,
          ...(capabilities && { capabilities }),
        };
        const proof = signIn && answer.signIn ? matchProof(signIn, accounts, answer.signIn) : null;
        const session = new AppSession(record, connectTransport, proof);
        session.announce();
        resolveApproval(session);
      });
    }
  };

  const link = await Link.open({
    relayUrl,
    keys: derivePairingKeys("app", secret),
    connectTransport,
    onMessage: handleAnswer,
  });
  const timer = setTimeout(() => fail("timeout", "The wallet did not answer in time"), timeoutMs);
  try {
    // The relay has the proposal before anyone sees the URI. The wallet can then show it even if
    // this page is suspended, as happens when both are on the same phone.
    const publicKey = bytesToHex(own.publicKey);
    await link.send(
      {
        type: "proposal",
        publicKey,
        metadata,
        chains,
        ...(signIn && { signIn }),
      } satisfies PairingMessage,
      ttl,
    );
  } catch (error) {
    clearTimeout(timer);
    link.close();
    throw error;
  }

  return {
    uri: formatPairingUri({ relayUrl, secret }),
    approval,
    cancel: () => fail("cancelled", "The pairing was cancelled"),
  };
}

/** A proof, with the account that it is about. */
export interface AccountProof extends SignInProof {
  /** CAIP-10 id, exactly as in the accounts of the session. */
  readonly account: string;
}

/** Finds the account that the wallet signed in with, if it signed what it was asked to. */
function matchProof(
  request: SignInRequest,
  accounts: readonly string[],
  { message, signature }: SignInProof,
): AccountProof | null {
  const account = accounts.find((candidate) => {
    try {
      return createSignInMessage({ ...request, account: candidate }) === message;
    } catch {
      return false;
    }
  });
  return account ? { account, message, signature } : null;
}

export interface ResumeAppSessionOptions {
  readonly connectTransport?: ConnectTransport;
}

/**
 * Picks up a session that {@link AppSession.save} returned earlier.
 *
 * Returns at once and connects in the background. Throws a {@link JabatError} with the code
 * `expired` when the session is too old. Several pages can use the same session at a time.
 */
export function resumeAppSession(saved: string, options: ResumeAppSessionOptions = {}): AppSession {
  const { connectTransport = WebSocketTransport.connect } = options;
  return new AppSession(parseAppRecord(saved), connectTransport);
}

interface PendingRequest {
  resolve(result: unknown): void;
  reject(error: unknown): void;
}

/** A session with a wallet that was paired through a relay. */
export class AppSession implements Session {
  readonly accounts: readonly string[];
  /** When the session ends by itself, in milliseconds since 1970. */
  readonly expiresAt: number;
  /**
   * What the user signed while connecting, or `null` if the wallet did not ask them. Only your
   * server can tell whether it is valid.
   */
  readonly signIn: AccountProof | null;
  readonly #record: SessionRecord;
  readonly #link: SessionLink;
  readonly #pending = new Map<string, PendingRequest>();

  /** @internal */
  constructor(
    record: SessionRecord,
    connectTransport: ConnectTransport,
    signIn: AccountProof | null = null,
  ) {
    this.signIn = signIn;
    this.accounts = record.accounts;
    this.expiresAt = record.expiresAt;
    this.#record = record;
    this.#link = new SessionLink({
      role: "app",
      record,
      connectTransport,
      onMessage: (message, confirm) => this.#receive(message, confirm),
    });
    this.#link.onEnd(() => this.#abandonRequests());
  }

  /**
   * Returns the session as text, for {@link resumeAppSession}.
   *
   * It contains the session's secret key. Whoever has it can send requests to the wallet.
   */
  save(): string {
    return serializeRecord("app", this.#record);
  }

  /** @internal Tells the wallet that the approval arrived. */
  announce(): void {
    this.#link.send({ type: "ready" }, MAX_TTL_SECONDS).catch(() => {});
  }

  /**
   * Asks the wallet to do something and resolves with its answer.
   *
   * A wallet that is away gets the request when it comes back, if that is before the timeout. What
   * it can do was part of its approval, so `wallet_getCapabilities` is answered without it.
   */
  request(request: WalletRequest, options: RequestOptions = {}): Promise<unknown> {
    const { chainId, method, params } = request;
    if (method === "wallet_getCapabilities") {
      return Promise.resolve(pickChains(this.#record.capabilities ?? {}, params));
    }
    const { timeoutMs = DEFAULT_REQUEST_TIMEOUT_MS } = options;
    const id = randomId();
    return new Promise((resolve, reject) => {
      const finish = (): void => {
        clearTimeout(timer);
        this.#pending.delete(id);
      };
      const pending: PendingRequest = {
        resolve: (result) => {
          finish();
          resolve(result);
        },
        reject: (error) => {
          finish();
          reject(error);
        },
      };
      const timer = setTimeout(() => {
        pending.reject(new JabatError("timeout", "The wallet did not answer in time"));
      }, timeoutMs);
      this.#pending.set(id, pending);
      this.#link
        .send(
          { type: "request", id, chainId, method, ...(params !== undefined && { params }) },
          Math.ceil(timeoutMs / 1000),
        )
        .catch(pending.reject);
    });
  }

  /** Never calls the handler: version 1 of the protocol fixes the accounts on approval. */
  onAccountsChange(_handler: (accounts: readonly string[]) => void): () => void {
    return () => {};
  }

  onDisconnect(handler: () => void): () => void {
    return this.#link.onEnd(handler);
  }

  /** Checks the connection now. Browsers do this by themselves when a page becomes visible. */
  reconnect(): void {
    this.#link.reconnect();
  }

  disconnect(): Promise<void> {
    return this.#link.end();
  }

  close(): void {
    this.#link.close();
    this.#abandonRequests();
  }

  #receive(message: SessionMessage, confirm: () => void): void {
    if (message.type !== "result" && message.type !== "error") return;
    const request = this.#pending.get(message.id);
    // Another page with the same session asked. The answer stays at the relay for it.
    if (!request) return;
    confirm();
    if (message.type === "result") request.resolve(message.result);
    else request.reject(new RpcError(message.code, message.message));
  }

  #abandonRequests(): void {
    for (const request of [...this.#pending.values()]) {
      request.reject(new JabatError("disconnected", "The session ended"));
    }
  }
}

/** Leaves out what the app did not ask for. */
function pickChains(capabilities: Capabilities, params: unknown): Capabilities {
  const [, chains] = Array.isArray(params) ? params : [];
  if (!Array.isArray(chains)) return capabilities;
  const wanted = new Set(["0x0", ...chains].map(Number));
  return Object.fromEntries(
    Object.entries(capabilities).filter(([chain]) => wanted.has(Number(chain))),
  );
}
