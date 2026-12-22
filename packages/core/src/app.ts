import { SecureChannel } from "./channel.ts";
import { Connection } from "./connection.ts";
import { generateKeyPair, randomTopic } from "./crypto.ts";
import { JabatError, type JabatErrorCode, RpcError } from "./errors.ts";
import { type AppMetadata, chainOf, isChainId, type PeerMessage } from "./messages.ts";
import {
  DEFAULT_REQUEST_TIMEOUT_MS,
  type RequestOptions,
  type Session,
  type WalletRequest,
} from "./session.ts";
import { type ConnectTransport, WebSocketTransport } from "./transport.ts";
import { assertRelayUrl, formatPairingUri } from "./uri.ts";

const DEFAULT_APPROVAL_TIMEOUT_MS = 5 * 60_000;

export interface CreatePairingOptions {
  readonly relayUrl: string;
  readonly metadata: AppMetadata;
  /** CAIP-2 ids of the chains the app asks for, such as `eip155:1`. */
  readonly chains: readonly string[];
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
  const { relayUrl, metadata, timeoutMs = DEFAULT_APPROVAL_TIMEOUT_MS } = options;
  const { connectTransport = WebSocketTransport.connect } = options;
  const chains = [...options.chains];
  assertRelayUrl(relayUrl);
  if (chains.length === 0 || !chains.every(isChainId)) {
    throw new JabatError("invalid_argument", "chains must be a non-empty list of CAIP-2 ids");
  }

  const own = generateKeyPair();
  const topic = randomTopic();
  const transport = await connectTransport(relayUrl);

  let connection: Connection | undefined;
  let settled = false;
  let resolveApproval: (session: AppSession) => void;
  let rejectApproval: (error: JabatError) => void;
  const approval = new Promise<AppSession>((resolve, reject) => {
    resolveApproval = resolve;
    rejectApproval = reject;
  });
  // Callers that only use `cancel` must not trigger an unhandled rejection.
  approval.catch(() => {});

  const fail = (code: JabatErrorCode, message: string): void => {
    if (settled) return;
    settled = true;
    clearTimeout(timer);
    rejectApproval(new JabatError(code, message));
    if (connection) void connection.end();
    else transport.close();
  };
  const timer = setTimeout(() => fail("timeout", "The wallet did not answer in time"), timeoutMs);
  transport.onClose(() => fail("disconnected", "Relay connection closed"));

  const handleAnswer = (message: PeerMessage): void => {
    if (settled || !connection) return;
    if (message.type === "reject") {
      fail("rejected", "The wallet rejected the connection");
    } else if (message.type === "approve") {
      if (!message.accounts.every((account) => chains.includes(chainOf(account) ?? ""))) {
        fail("protocol_error", "The wallet approved accounts on chains that were not requested");
        return;
      }
      settled = true;
      clearTimeout(timer);
      resolveApproval(new AppSession(connection, message.accounts));
    }
  };

  try {
    await transport.subscribe(topic, {
      onMessage: (payload) => {
        if (connection) {
          connection.receive(payload);
          return;
        }
        // The first valid hello wins. Everything else is noise from the relay.
        const channel = SecureChannel.accept(payload, own, topic);
        if (!channel || settled) return;
        connection = new Connection(transport, channel, topic);
        connection.onMessage = handleAnswer;
        connection.onClose(() => fail("disconnected", "The wallet disconnected"));
        connection.send({ type: "proposal", metadata, chains }).catch(() => {
          fail("disconnected", "The wallet disconnected");
        });
      },
      onPeerLeft: () => connection?.abandon(),
    });
  } catch (error) {
    fail("relay_error", "Could not subscribe to the relay");
    throw error;
  }

  return {
    uri: formatPairingUri({ topic, relayUrl, appPublicKey: own.publicKey }),
    approval,
    cancel: () => fail("cancelled", "The pairing was cancelled"),
  };
}

interface PendingRequest {
  resolve(result: unknown): void;
  reject(error: Error): void;
}

/** A session with a wallet that was paired through a relay. */
export class AppSession implements Session {
  readonly accounts: readonly string[];
  readonly #connection: Connection;
  readonly #pending = new Map<number, PendingRequest>();
  #nextId = 0;

  /** @internal */
  constructor(connection: Connection, accounts: readonly string[]) {
    this.accounts = accounts;
    this.#connection = connection;
    connection.onMessage = (message) => this.#receive(message);
    connection.onClose(() => {
      for (const request of [...this.#pending.values()]) {
        request.reject(new JabatError("disconnected", "The session ended"));
      }
    });
  }

  request(request: WalletRequest, options: RequestOptions = {}): Promise<unknown> {
    const { chainId, method, params } = request;
    const { timeoutMs = DEFAULT_REQUEST_TIMEOUT_MS } = options;
    const id = this.#nextId++;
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
      this.#connection
        .send({ type: "request", id, chainId, method, ...(params !== undefined && { params }) })
        .catch(pending.reject);
    });
  }

  /** Never calls the handler: version 1 of the protocol fixes the accounts on approval. */
  onAccountsChange(_handler: (accounts: readonly string[]) => void): () => void {
    return () => {};
  }

  onDisconnect(handler: () => void): () => void {
    return this.#connection.onClose(handler);
  }

  disconnect(): Promise<void> {
    return this.#connection.end();
  }

  #receive(message: PeerMessage): void {
    if (message.type === "result") {
      this.#pending.get(message.id)?.resolve(message.result);
    } else if (message.type === "error") {
      this.#pending.get(message.id)?.reject(new RpcError(message.code, message.message));
    }
  }
}
