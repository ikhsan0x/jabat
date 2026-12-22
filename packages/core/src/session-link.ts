import { deriveSessionKeys, type Role } from "./crypto.ts";
import { Link } from "./link.ts";
import { parseSessionMessage, type SessionMessage } from "./messages.ts";
import { MAX_TTL_SECONDS } from "./protocol.ts";
import type { SessionRecord } from "./saved-session.ts";
import type { ConnectTransport } from "./transport.ts";

export interface SessionLinkOptions {
  readonly role: Role;
  readonly record: SessionRecord;
  readonly connectTransport: ConnectTransport;
  readonly pushUrl?: string | undefined;
  readonly onMessage: (message: SessionMessage, confirm: () => void) => void;
}

/** What the two sides of a session have in common: how it runs, and how it ends. */
export class SessionLink {
  readonly #link: Link;
  readonly #endHandlers = new Set<() => void>();
  #expiry: ReturnType<typeof setTimeout> | undefined;
  #isOpen = true;
  /** Over for good, as opposed to closed for now. */
  #isOver = false;

  constructor({ role, record, connectTransport, pushUrl, onMessage }: SessionLinkOptions) {
    this.setExpiry(record.expiresAt);
    this.#link = Link.start({
      relayUrl: record.relayUrl,
      keys: deriveSessionKeys(role, record.secret),
      connectTransport,
      pushUrl,
      onMessage: (value, confirm) => {
        const message = parseSessionMessage(value);
        if (!message || !this.#isOpen) return;
        onMessage(message, confirm);
        if (message.type === "disconnect") {
          confirm();
          this.#finish();
        }
      },
    });
  }

  send(message: SessionMessage, ttl: number): Promise<void> {
    return this.#link.send(message, ttl);
  }

  reconnect(): void {
    this.#link.reconnect();
  }

  setExpiry(expiresAt: number): void {
    clearTimeout(this.#expiry);
    this.#expiry = setTimeout(() => this.#finish(), expiresAt - Date.now());
  }

  /**
   * Calls the handler when the session is over for good, or soon if it already is. Returns a
   * function that removes it.
   */
  onEnd(handler: () => void): () => void {
    if (this.#isOver) queueMicrotask(handler);
    else this.#endHandlers.add(handler);
    return () => this.#endHandlers.delete(handler);
  }

  /** Tells the other side that the session is over. */
  async end(): Promise<void> {
    if (!this.#isOpen) return;
    const goodbye = this.#link.end({ type: "disconnect" }, MAX_TTL_SECONDS);
    this.#stop();
    await goodbye;
  }

  /** Lets go of the connection only. The session can be picked up again. */
  close(): void {
    if (!this.#isOpen) return;
    this.#isOpen = false;
    clearTimeout(this.#expiry);
    this.#endHandlers.clear();
    this.#link.close();
  }

  #finish(): void {
    if (!this.#isOpen) return;
    this.#stop();
    this.#link.close();
  }

  #stop(): void {
    this.#isOpen = false;
    this.#isOver = true;
    clearTimeout(this.#expiry);
    for (const handler of [...this.#endHandlers]) handler();
    this.#endHandlers.clear();
  }
}
