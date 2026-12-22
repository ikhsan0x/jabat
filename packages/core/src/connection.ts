import type { SecureChannel } from "./channel.ts";
import { JabatError } from "./errors.ts";
import type { PeerMessage } from "./messages.ts";
import type { Transport } from "./transport.ts";

/** Joins a transport and a secure channel into one live link to the other peer. */
export class Connection {
  onMessage: (message: PeerMessage) => void = () => {};
  readonly #transport: Transport;
  readonly #channel: SecureChannel;
  readonly #topic: string;
  readonly #closeHandlers = new Set<() => void>();
  #closed = false;

  constructor(transport: Transport, channel: SecureChannel, topic: string) {
    this.#transport = transport;
    this.#channel = channel;
    this.#topic = topic;
    transport.onClose(() => this.#close());
  }

  /** Feeds a payload from the transport into the connection. */
  receive(payload: string): void {
    if (this.#closed) return;
    const message = this.#channel.decrypt(payload);
    if (!message) return;
    if (message.type === "disconnect") this.#close();
    else this.onMessage(message);
  }

  /** Ends the connection without a goodbye, because the other peer is gone. */
  abandon(): void {
    this.#close();
  }

  async send(message: PeerMessage, ownPublicKey?: Uint8Array): Promise<void> {
    if (this.#closed) throw new JabatError("disconnected", "The connection is closed");
    await this.#transport.publish(this.#topic, this.#channel.encrypt(message, ownPublicKey));
  }

  /** Registers a handler for the end of the connection. Returns a function that removes it. */
  onClose(handler: () => void): () => void {
    this.#closeHandlers.add(handler);
    return () => this.#closeHandlers.delete(handler);
  }

  /** Sends a final message, which is best effort, and closes the connection. */
  async end(message: PeerMessage = { type: "disconnect" }): Promise<void> {
    if (this.#closed) return;
    // The other peer may already be gone, in which case there is nobody left to tell.
    await this.send(message).catch(() => {});
    this.#close();
  }

  #close(): void {
    if (this.#closed) return;
    this.#closed = true;
    this.#transport.close();
    for (const handler of this.#closeHandlers) handler();
    this.#closeHandlers.clear();
  }
}
