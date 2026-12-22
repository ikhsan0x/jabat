import { SecureChannel } from "./channel.ts";
import { Connection } from "./connection.ts";
import { generateKeyPair } from "./crypto.ts";
import { JabatError, RpcError, RpcErrorCode } from "./errors.ts";
import { type AppMetadata, chainOf, type PeerMessage } from "./messages.ts";
import type { WalletRequest } from "./session.ts";
import { type ConnectTransport, WebSocketTransport } from "./transport.ts";
import { parsePairingUri } from "./uri.ts";

const DEFAULT_TIMEOUT_MS = 15_000;

/**
 * Answers a request from the app. Ask the user before signing anything.
 *
 * Throw an {@link RpcError} to refuse. Any other error reaches the app only as a
 * generic internal error, so wallet internals do not leak.
 */
export type RequestHandler = (request: WalletRequest) => unknown;

export interface OpenPairingOptions {
  /** How long the app has to describe itself. Defaults to 15 seconds. */
  readonly timeoutMs?: number;
  readonly connectTransport?: ConnectTransport;
}

export interface ApproveOptions {
  /** CAIP-10 ids of the accounts to share, such as `eip155:1:0xabc...`. */
  readonly accounts: readonly string[];
  readonly onRequest: RequestHandler;
}

/** Opens a scanned pairing URI on the wallet side and waits for the app's proposal. */
export async function openPairing(
  uri: string,
  options: OpenPairingOptions = {},
): Promise<Proposal> {
  const { connectTransport = WebSocketTransport.connect, timeoutMs = DEFAULT_TIMEOUT_MS } = options;
  const { topic, relayUrl, appPublicKey } = parsePairingUri(uri);
  const own = generateKeyPair();
  let channel: SecureChannel;
  try {
    channel = new SecureChannel("wallet", own, appPublicKey, topic);
  } catch (cause) {
    throw new JabatError("invalid_uri", "The pairing URI contains an invalid key", { cause });
  }
  const transport = await connectTransport(relayUrl);
  const connection = new Connection(transport, channel, topic);

  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await new Promise<Proposal>((resolve, reject) => {
      timer = setTimeout(() => {
        reject(new JabatError("timeout", "The app did not answer in time"));
      }, timeoutMs);
      connection.onClose(() => reject(new JabatError("disconnected", "The app disconnected")));
      connection.onMessage = (message) => {
        if (message.type === "proposal") {
          resolve(new Proposal(connection, message.metadata, message.chains));
        }
      };
      transport
        .subscribe(topic, {
          onMessage: (payload) => connection.receive(payload),
          onPeerLeft: () => connection.abandon(),
        })
        .then(() => connection.send({ type: "hello" }, own.publicKey))
        .catch(reject);
    });
  } catch (error) {
    void connection.end();
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

/** An app's request to connect, waiting for the user's decision. */
export class Proposal {
  /** Self-declared by the app. Show it to the user as unverified. */
  readonly metadata: AppMetadata;
  /** CAIP-2 ids of the chains the app asks for. */
  readonly chains: readonly string[];
  readonly #connection: Connection;
  #decided = false;

  /** @internal */
  constructor(connection: Connection, metadata: AppMetadata, chains: readonly string[]) {
    this.metadata = metadata;
    this.chains = chains;
    this.#connection = connection;
    connection.onMessage = () => {};
  }

  async approve({ accounts, onRequest }: ApproveOptions): Promise<WalletSession> {
    if (
      accounts.length === 0 ||
      !accounts.every((account) => this.chains.includes(chainOf(account) ?? ""))
    ) {
      throw new JabatError(
        "invalid_argument",
        "accounts must be a non-empty list of CAIP-10 ids on the proposed chains",
      );
    }
    this.#decide();
    const session = new WalletSession(this.#connection, accounts, onRequest);
    await this.#connection.send({ type: "approve", accounts: [...accounts] });
    return session;
  }

  async reject(): Promise<void> {
    this.#decide();
    await this.#connection.end({ type: "reject" });
  }

  /** Calls the handler if the app gives up. Returns a function that removes it. */
  onDisconnect(handler: () => void): () => void {
    return this.#connection.onClose(handler);
  }

  #decide(): void {
    if (this.#decided) {
      throw new JabatError("invalid_argument", "The proposal was already approved or rejected");
    }
    this.#decided = true;
  }
}

/** An approved connection, as seen by the wallet. */
export class WalletSession {
  /** CAIP-10 ids of the shared accounts. */
  readonly accounts: readonly string[];
  readonly #connection: Connection;
  readonly #chains: ReadonlySet<string | null>;
  readonly #onRequest: RequestHandler;

  /** @internal */
  constructor(connection: Connection, accounts: readonly string[], onRequest: RequestHandler) {
    this.accounts = [...accounts];
    this.#connection = connection;
    this.#chains = new Set(accounts.map(chainOf));
    this.#onRequest = onRequest;
    connection.onMessage = (message) => void this.#receive(message);
  }

  /** Calls the handler when either side ends the session. Returns a function that removes it. */
  onDisconnect(handler: () => void): () => void {
    return this.#connection.onClose(handler);
  }

  disconnect(): Promise<void> {
    return this.#connection.end();
  }

  async #receive(message: PeerMessage): Promise<void> {
    if (message.type !== "request") return;
    const { id, chainId, method, params } = message;
    const answer = await this.#answer(id, {
      chainId,
      method,
      ...(params !== undefined && { params }),
    });
    // If the app is gone by now, there is nobody left to answer.
    await this.#connection.send(answer).catch(() => {});
  }

  async #answer(id: number, request: WalletRequest): Promise<PeerMessage> {
    try {
      if (!this.#chains.has(request.chainId)) {
        throw new RpcError(RpcErrorCode.Unauthorized, `Chain not approved: ${request.chainId}`);
      }
      const result = (await this.#onRequest(request)) ?? null;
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
