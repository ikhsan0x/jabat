import { type LinkKeys, open, seal } from "./crypto.ts";
import { JabatError } from "./errors.ts";
import { MAX_NOTIFY_SECONDS, parseJsonObject } from "./protocol.ts";
import type { ConnectTransport, Transport } from "./transport.ts";

export interface LinkOptions {
  readonly relayUrl: string;
  readonly keys: LinkKeys;
  readonly connectTransport: ConnectTransport;
  /** Where the relay announces messages while this side is away. */
  readonly pushUrl?: string | undefined;
  /**
   * Receives each decrypted message, possibly more than once.
   *
   * A message that is not confirmed stays at the relay until it expires, and arrives again with
   * the next connection.
   */
  readonly onMessage: (message: unknown, confirm: () => void) => void;
}

interface OutgoingMessage {
  readonly payload: string;
  readonly expiresAt: number;
  resolve(): void;
  reject(error: unknown): void;
}

const FIRST_RETRY_MS = 500;
const LONGEST_RETRY_MS = 30_000;
/** A connection that ends sooner counts as a failure, or a busy relay would be hit without pause. */
const STABLE_AFTER_MS = 10_000;
/** How long a closing link tries to deliver its last message. */
const GOODBYE_TIMEOUT_MS = 3_000;

/**
 * An encrypted link to the other peer that survives lost connections.
 *
 * It reconnects for as long as it is open, and sends whatever the relay does not have yet.
 */
export class Link {
  readonly #options: LinkOptions;
  readonly #outgoing = new Set<OutgoingMessage>();
  #transport: Transport | null = null;
  #closed = false;
  #skipWait: () => void = () => {};

  private constructor(options: LinkOptions) {
    this.#options = options;
    if (typeof window !== "undefined" && typeof document !== "undefined") {
      window.addEventListener("online", this.reconnect);
      document.addEventListener("visibilitychange", this.#handleVisibility);
    }
  }

  /**
   * Connects, and rejects if that fails.
   *
   * Once it resolves, every message that was waiting has been handed to `onMessage`.
   */
  static async open(options: LinkOptions): Promise<Link> {
    const link = new Link(options);
    try {
      await link.#connect();
    } catch (error) {
      link.close();
      throw error;
    }
    void link.#stayConnected();
    return link;
  }

  /** Connects in the background, and keeps trying. */
  static start(options: LinkOptions): Link {
    const link = new Link(options);
    void link.#stayConnected();
    return link;
  }

  /**
   * Resolves once the relay has the message, however many connections that takes.
   *
   * The relay keeps it for `ttl` seconds. Rejects if it could not be handed over in that time.
   */
  async send(message: object, ttl: number): Promise<void> {
    if (this.#closed) throw new JabatError("disconnected", "The connection is closed");
    const { keys } = this.#options;
    const payload = seal(keys.send, JSON.stringify(message), keys.outbox);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        outgoing.reject(new JabatError("timeout", "The relay could not be reached in time"));
      }, ttl * 1000);
      const finish = (): void => {
        clearTimeout(timer);
        this.#outgoing.delete(outgoing);
      };
      const outgoing: OutgoingMessage = {
        payload,
        expiresAt: Date.now() + ttl * 1000,
        resolve: () => {
          finish();
          resolve();
        },
        reject: (error) => {
          finish();
          reject(error);
        },
      };
      this.#outgoing.add(outgoing);
      if (this.#transport) void this.#publish(this.#transport, outgoing);
    });
  }

  /** Checks the connection, or connects now instead of waiting for the next attempt. */
  readonly reconnect = (): void => {
    // A dead connection closes when the ping gets no answer, and is then replaced.
    if (this.#transport) this.#transport.ping().catch(() => {});
    else this.#skipWait();
  };

  /** Sends a last message, which is best effort, and closes. */
  async end(message: object, ttl: number): Promise<void> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<void>((resolve) => {
      timer = setTimeout(resolve, GOODBYE_TIMEOUT_MS);
    });
    await Promise.race([this.send(message, ttl).catch(() => {}), timeout]);
    clearTimeout(timer);
    this.close();
  }

  close(): void {
    if (this.#closed) return;
    this.#closed = true;
    if (typeof window !== "undefined" && typeof document !== "undefined") {
      window.removeEventListener("online", this.reconnect);
      document.removeEventListener("visibilitychange", this.#handleVisibility);
    }
    for (const outgoing of [...this.#outgoing]) {
      outgoing.reject(new JabatError("disconnected", "The connection is closed"));
    }
    this.#transport?.close();
    this.#skipWait();
  }

  readonly #handleVisibility = (): void => {
    if (document.visibilityState === "visible") this.reconnect();
  };

  async #connect(): Promise<void> {
    const { relayUrl, keys, connectTransport } = this.#options;
    const transport = await connectTransport(relayUrl);
    try {
      await transport.subscribe(keys.inbox, (payload, confirm) => this.#receive(payload, confirm));
      if (this.#closed) throw new JabatError("disconnected", "The connection is closed");
    } catch (error) {
      transport.close();
      throw error;
    }
    this.#transport = transport;
    if (this.#options.pushUrl) {
      // Again with every connection, because the relay may have been restarted. If it does not
      // allow the URL, the wallet still gets its messages when it is opened.
      transport.notify(keys.inbox, this.#options.pushUrl, MAX_NOTIFY_SECONDS).catch(() => {});
    }
    for (const outgoing of this.#outgoing) void this.#publish(transport, outgoing);
  }

  async #stayConnected(): Promise<void> {
    let failures = 0;
    while (!this.#closed) {
      if (!this.#transport) {
        try {
          await this.#connect();
        } catch {
          await this.#wait(failures++);
          continue;
        }
      }
      const connectedAt = Date.now();
      await new Promise<void>((resolve) => this.#transport?.onClose(resolve));
      this.#transport = null;
      if (Date.now() - connectedAt >= STABLE_AFTER_MS) failures = 0;
      else await this.#wait(failures++);
    }
  }

  async #publish(transport: Transport, outgoing: OutgoingMessage): Promise<void> {
    const { payload, expiresAt, resolve, reject } = outgoing;
    const ttl = Math.max(1, Math.ceil((expiresAt - Date.now()) / 1000));
    try {
      await transport.publish(this.#options.keys.outbox, payload, ttl);
      resolve();
    } catch (error) {
      // If only the connection broke, the next one sends the message again.
      if (!(error instanceof JabatError && error.code === "disconnected")) reject(error);
    }
  }

  #receive(payload: string, confirm: () => void): void {
    if (this.#closed) return;
    const { keys, onMessage } = this.#options;
    let plaintext: string;
    try {
      plaintext = open(keys.receive, payload, keys.inbox);
    } catch {
      // The relay, or someone who knows the topic, sent garbage.
      return;
    }
    onMessage(parseJsonObject(plaintext), confirm);
  }

  /** Waits longer after every failure, and never quite as long as other clients do. */
  #wait(failures: number): Promise<void> {
    if (this.#closed) return Promise.resolve();
    const longest = Math.min(LONGEST_RETRY_MS, FIRST_RETRY_MS * 2 ** Math.min(failures, 10));
    return new Promise((resolve) => {
      const timer = setTimeout(resolve, longest * (0.5 + Math.random() / 2));
      this.#skipWait = () => {
        clearTimeout(timer);
        resolve();
      };
    });
  }
}
