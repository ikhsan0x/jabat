import { bytesToHex, hexToBytes } from "@noble/hashes/utils.js";
import type { Capabilities } from "./calls.ts";
import { derivePairingKeys, deriveSessionSecret, generateKeyPair } from "./crypto.ts";
import { JabatError, RpcError, RpcErrorCode } from "./errors.ts";
import { Link } from "./link.ts";
import {
  type AppMetadata,
  chainOf,
  type PairingMessage,
  parsePairingMessage,
  type SessionMessage,
} from "./messages.ts";
import {
  MAX_LIFETIME_SECONDS,
  parseWalletRecord,
  serializeRecord,
  type WalletSessionRecord,
} from "./saved-session.ts";
import type { WalletRequest } from "./session.ts";
import { SessionLink } from "./session-link.ts";
import type { SignInProof, SignInRequest } from "./sign-in.ts";
import { type ConnectTransport, WebSocketTransport } from "./transport.ts";
import { type PairingParams, parsePairingUri } from "./uri.ts";

/** How long the relay keeps an answer for an app that is away. */
const ANSWER_TTL_SECONDS = 5 * 60;
/** How long an app has to pick up an approval before the wallet forgets the session. */
const CONFIRMATION_TIMEOUT_MS = 24 * 60 * 60_000;
/** Far more than anyone approves in one session, and still small to store. */
const MAX_SEEN_REQUESTS = 1000;

/**
 * Answers a request from the app. Ask the user before signing anything.
 *
 * Throw an {@link RpcError} to refuse. Any other error reaches the app only as a
 * generic internal error, so wallet internals do not leak.
 */
export type RequestHandler = (request: WalletRequest) => unknown;

export interface WalletSessionOptions {
  readonly onRequest: RequestHandler;
  /**
   * Stores the session, for {@link resumeWalletSession}. Called whenever it changes.
   *
   * The text contains the session's secret key, so keep it where the wallet keeps other secrets.
   * If this returns a promise, the wallet waits for it before it shows a request.
   */
  readonly onChange?: (saved: string) => unknown;
  /**
   * An HTTPS URL of your push service that wakes up this device. The relay sends an empty POST
   * request to it when a message waits and the wallet is away, if its operator allows your host.
   */
  readonly pushUrl?: string;
}

export interface OpenPairingOptions {
  readonly connectTransport?: ConnectTransport;
}

export interface ApproveOptions extends WalletSessionOptions {
  /** CAIP-10 ids of the accounts to share, such as `eip155:1:0xabc...`. */
  readonly accounts: readonly string[];
  /** The answer to {@link Proposal.signIn}, if the user agreed to it. */
  readonly signIn?: SignInProof;
  /**
   * What the wallet can do beyond the usual, as it would answer `wallet_getCapabilities`. The app
   * remembers it, so it never has to ask.
   */
  readonly capabilities?: Capabilities;
  /** How long the session may last. Defaults to seven days, which is also the maximum. */
  readonly lifetimeMs?: number;
}

/**
 * Opens a scanned pairing URI on the wallet side and returns the app's proposal.
 *
 * Works even if the app is suspended. Rejects with the code `expired` when the URI is too old, was
 * cancelled, or was used already.
 */
export async function openPairing(
  uri: string,
  options: OpenPairingOptions = {},
): Promise<Proposal> {
  const { connectTransport = WebSocketTransport.connect } = options;
  const params = parsePairingUri(uri);

  let offer: Offer | undefined;
  let proposal: Proposal | undefined;
  let isCancelled = false;
  const link = await Link.open({
    relayUrl: params.relayUrl,
    keys: derivePairingKeys("wallet", params.secret),
    connectTransport,
    onMessage: (value, confirm) => {
      const message = parsePairingMessage(value);
      if (message?.type === "cancel") {
        isCancelled = true;
        proposal?.withdraw();
      } else if (message?.type === "proposal") {
        // Not confirmed until the user decides, so that the same URI can be opened again.
        if (offer) offer.confirm = confirm;
        else offer = { ...message, confirm };
      }
    },
  });
  if (!offer || isCancelled) {
    link.close();
    throw new JabatError("expired", "The pairing URI has expired or was already used");
  }
  proposal = new Proposal(link, offer, params, connectTransport);
  return proposal;
}

type Offer = Extract<PairingMessage, { type: "proposal" }> & {
  /** Removes the proposal from the relay. Replaced when the link reconnects. */
  confirm: () => void;
};

/** An app's request to connect, waiting for the user's decision. */
export class Proposal {
  /** Self-declared by the app. Show it to the user as unverified. */
  readonly metadata: AppMetadata;
  /** CAIP-2 ids of the chains the app asks for. */
  readonly chains: readonly string[];
  /**
   * What the app wants the user to sign in the same step, or `null`. Show it, and pass it with one of
   * the accounts to `createSignInMessage` to get the message.
   */
  readonly signIn: SignInRequest | null;
  readonly #link: Link;
  readonly #offer: Offer;
  readonly #params: PairingParams;
  readonly #connectTransport: ConnectTransport;
  readonly #withdrawHandlers = new Set<() => void>();
  #state: "open" | "decided" | "withdrawn" = "open";

  /** @internal */
  constructor(link: Link, offer: Offer, params: PairingParams, connectTransport: ConnectTransport) {
    this.metadata = offer.metadata;
    this.chains = offer.chains;
    this.signIn = offer.signIn ?? null;
    this.#link = link;
    this.#offer = offer;
    this.#params = params;
    this.#connectTransport = connectTransport;
  }

  /**
   * Shares accounts with the app.
   *
   * Resolves once the relay has the approval. The app may pick it up later, for example when the
   * user goes back to the browser.
   */
  async approve(options: ApproveOptions): Promise<WalletSession> {
    const { accounts, signIn, capabilities } = options;
    const { lifetimeMs = MAX_LIFETIME_SECONDS * 1000 } = options;
    if (
      accounts.length === 0 ||
      !accounts.every((account) => this.chains.includes(chainOf(account) ?? ""))
    ) {
      throw new JabatError(
        "invalid_argument",
        "accounts must be a non-empty list of CAIP-10 ids on the proposed chains",
      );
    }
    const lifetime = Math.min(Math.floor(lifetimeMs / 1000), MAX_LIFETIME_SECONDS);
    if (!(lifetime > 0)) {
      throw new JabatError("invalid_argument", "lifetimeMs must be at least one second");
    }
    this.#decide();

    const own = generateKeyPair();
    const { relayUrl, secret } = this.#params;
    const now = Date.now();
    const record: WalletSessionRecord = {
      relayUrl,
      secret: deriveSessionSecret("wallet", own, hexToBytes(this.#offer.publicKey), secret),
      accounts: [...accounts],
      expiresAt: now + lifetime * 1000,
      metadata: this.metadata,
      confirmBy: now + CONFIRMATION_TIMEOUT_MS,
      seenRequests: [],
    };
    const publicKey = bytesToHex(own.publicKey);
    try {
      await this.#answer({
        type: "approve",
        publicKey,
        accounts: [...accounts],
        lifetime,
        ...(signIn && { signIn }),
        ...(capabilities && { capabilities }),
      });
    } finally {
      this.#link.close();
    }
    const session = new WalletSession(record, options, this.#connectTransport);
    await session.store();
    return session;
  }

  async reject(): Promise<void> {
    this.#decide();
    try {
      await this.#answer({ type: "reject" });
    } finally {
      this.#link.close();
    }
  }

  /** Calls the handler if the app gives up. Returns a function that removes it. */
  onDisconnect(handler: () => void): () => void {
    this.#withdrawHandlers.add(handler);
    return () => this.#withdrawHandlers.delete(handler);
  }

  /** @internal The app gave up, or took the answer of another wallet. */
  withdraw(): void {
    if (this.#state !== "open") return;
    this.#state = "withdrawn";
    this.#link.close();
    for (const handler of this.#withdrawHandlers) handler();
  }

  async #answer(answer: PairingMessage): Promise<void> {
    await this.#link.send(answer, ANSWER_TTL_SECONDS);
    this.#offer.confirm();
  }

  #decide(): void {
    if (this.#state === "withdrawn") {
      throw new JabatError("disconnected", "The app gave up on the connection");
    }
    if (this.#state === "decided") {
      throw new JabatError("invalid_argument", "The proposal was already approved or rejected");
    }
    this.#state = "decided";
  }
}

export interface ResumeWalletSessionOptions extends WalletSessionOptions {
  readonly connectTransport?: ConnectTransport;
}

/**
 * Picks up a session that `onChange` stored earlier, for example when the wallet starts.
 *
 * Returns at once and connects in the background. Throws a {@link JabatError} with the code
 * `expired` when the session is too old. Resume each session only once at a time.
 */
export function resumeWalletSession(
  saved: string,
  options: ResumeWalletSessionOptions,
): WalletSession {
  const { connectTransport = WebSocketTransport.connect } = options;
  return new WalletSession(parseWalletRecord(saved), options, connectTransport);
}

/** An approved connection, as seen by the wallet. */
export class WalletSession {
  /** CAIP-10 ids of the shared accounts. */
  readonly accounts: readonly string[];
  /** Self-declared by the app. Show it to the user as unverified. */
  readonly metadata: AppMetadata;
  /** When the session ends by itself, in milliseconds since 1970. */
  readonly expiresAt: number;
  readonly #record: WalletSessionRecord;
  readonly #link: SessionLink;
  readonly #chains: ReadonlySet<string | null>;
  readonly #options: WalletSessionOptions;
  /** Survives restarts, so that neither the relay nor a retry can show a request twice. */
  readonly #seenRequests: Set<string>;
  readonly #working = new Set<Promise<void>>();
  #confirmBy: number | null;

  /** @internal */
  constructor(
    record: WalletSessionRecord,
    options: WalletSessionOptions,
    connectTransport: ConnectTransport,
  ) {
    this.accounts = record.accounts;
    this.metadata = record.metadata;
    this.expiresAt = record.expiresAt;
    this.#record = record;
    this.#options = options;
    this.#chains = new Set(record.accounts.map(chainOf));
    this.#seenRequests = new Set(record.seenRequests);
    this.#confirmBy = record.confirmBy;
    const { expiresAt, confirmBy } = record;
    this.#link = new SessionLink({
      role: "wallet",
      record: { ...record, expiresAt: Math.min(expiresAt, confirmBy ?? expiresAt) },
      connectTransport,
      pushUrl: options.pushUrl,
      onMessage: (message, confirm) => {
        const work = this.#receive(message, confirm).finally(() => this.#working.delete(work));
        this.#working.add(work);
      },
    });
  }

  /** Calls the handler when the session is over, so that the wallet can delete what it stored. */
  onDisconnect(handler: () => void): () => void {
    return this.#link.onEnd(handler);
  }

  /** Checks the connection now. Call it when a phone app comes back to the foreground. */
  reconnect(): void {
    this.#link.reconnect();
  }

  /**
   * Resolves once every request has been answered and the relay has the answers.
   *
   * Wait for it before you close the window of a wallet that runs in the browser.
   */
  async idle(): Promise<void> {
    while (this.#working.size > 0) await Promise.all(this.#working);
  }

  /** Ends the session for both sides. */
  disconnect(): Promise<void> {
    return this.#link.end();
  }

  /** Lets go of the connection without ending the session. */
  close(): void {
    this.#link.close();
  }

  /** @internal */
  async store(): Promise<void> {
    const record: WalletSessionRecord = {
      ...this.#record,
      confirmBy: this.#confirmBy,
      seenRequests: [...this.#seenRequests],
    };
    try {
      await this.#options.onChange?.(serializeRecord("wallet", record));
    } catch {
      // Storage that fails must not stop the session that is running.
    }
  }

  async #receive(message: SessionMessage, confirm: () => void): Promise<void> {
    if (this.#confirmBy !== null) {
      this.#confirmBy = null;
      this.#link.setExpiry(this.expiresAt);
      if (message.type !== "request") void this.store();
    }
    if (message.type === "ready") confirm();
    if (message.type !== "request") return;

    const { id, chainId, method, params } = message;
    if (this.#seenRequests.has(id)) {
      confirm();
      return;
    }
    this.#seenRequests.add(id);
    const [oldest] = this.#seenRequests;
    if (oldest && this.#seenRequests.size > MAX_SEEN_REQUESTS) this.#seenRequests.delete(oldest);
    // Remember it before the relay forgets it, and before the user can act on it.
    await this.store();
    confirm();
    const answer = await this.#answer(id, {
      chainId,
      method,
      ...(params !== undefined && { params }),
    });
    // Fails only if the session ended in the meantime, or the relay was away for too long.
    await this.#link.send(answer, ANSWER_TTL_SECONDS).catch(() => {});
  }

  async #answer(id: string, request: WalletRequest): Promise<SessionMessage> {
    try {
      if (!this.#chains.has(request.chainId)) {
        throw new RpcError(RpcErrorCode.Unauthorized, `Chain not approved: ${request.chainId}`);
      }
      const result = (await this.#options.onRequest(request)) ?? null;
      // Fail here, where the app still gets an answer, if the result is not JSON.
      JSON.stringify(result);
      return { type: "result", id, result };
    } catch (error) {
      const { code, message } =
        error instanceof RpcError
          ? error
          : { code: RpcErrorCode.Internal, message: "Internal wallet error" };
      return { type: "error", id, code, message };
    }
  }
}
