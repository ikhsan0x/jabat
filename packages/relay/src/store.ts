import { Mailbox, type MailboxLimits, type StoredMessage } from "./mailbox.ts";

export interface AddResult {
  readonly id: number;
  /** Whether a subscriber was connected, on any instance. It may still not get the message. */
  readonly hasListener: boolean;
}

/** Where messages wait, and how they reach the instance that the receiver is connected to. */
export interface Store {
  /** Keeps a message and passes it to all listeners. Returns `null` when there is no room. */
  add(
    topic: string,
    payload: string,
    ttlSeconds: number,
    sender: string,
  ): Promise<AddResult | null>;
  /** Returns the messages that are waiting, oldest first. */
  list(topic: string): Promise<Pick<StoredMessage, "id" | "payload">[]>;
  has(topic: string, id: number): Promise<boolean>;
  remove(topic: string, id: number): Promise<void>;
  /** Calls the handler for every new message. Returns a function that stops it. */
  listen(topic: string, handler: MessageHandler): Promise<() => Promise<void>>;
  /** Remembers whom to notify about messages that wait for the topic's subscriber. */
  setPushUrl(topic: string, url: string, ttlSeconds: number): Promise<void>;
  getPushUrl(topic: string): Promise<string | null>;
  /** Removes what has expired, if that does not happen by itself. */
  sweep(): void;
  readonly isReady: boolean;
  close(): Promise<void>;
}

export type MessageHandler = (message: Pick<StoredMessage, "id" | "payload">) => void;

/** Keeps everything in this process. A restart loses it, and other instances do not see it. */
export class MemoryStore implements Store {
  readonly isReady = true;
  readonly #mailbox: Mailbox;
  readonly #listeners = new Map<string, Set<MessageHandler>>();
  readonly #pushUrls = new Map<string, { url: string; expiresAt: number }>();

  constructor(limits: MailboxLimits) {
    this.#mailbox = new Mailbox(limits);
  }

  async add(
    topic: string,
    payload: string,
    ttlSeconds: number,
    sender: string,
  ): Promise<AddResult | null> {
    const message = this.#mailbox.add(topic, payload, ttlSeconds, sender);
    if (!message) return null;
    const listeners = this.#listeners.get(topic);
    for (const listener of listeners ?? []) listener(message);
    return { id: message.id, hasListener: listeners !== undefined };
  }

  async list(topic: string): Promise<StoredMessage[]> {
    return this.#mailbox.list(topic);
  }

  async has(topic: string, id: number): Promise<boolean> {
    return this.#mailbox.list(topic).some((message) => message.id === id);
  }

  async remove(topic: string, id: number): Promise<void> {
    this.#mailbox.remove(topic, id);
  }

  async listen(topic: string, handler: MessageHandler): Promise<() => Promise<void>> {
    const listeners = this.#listeners.get(topic) ?? new Set();
    this.#listeners.set(topic, listeners.add(handler));
    return async () => {
      listeners.delete(handler);
      if (listeners.size === 0 && this.#listeners.get(topic) === listeners) {
        this.#listeners.delete(topic);
      }
    };
  }

  async setPushUrl(topic: string, url: string, ttlSeconds: number): Promise<void> {
    this.#pushUrls.set(topic, { url, expiresAt: Date.now() + ttlSeconds * 1000 });
  }

  async getPushUrl(topic: string): Promise<string | null> {
    const entry = this.#pushUrls.get(topic);
    return entry && entry.expiresAt > Date.now() ? entry.url : null;
  }

  sweep(): void {
    this.#mailbox.sweep();
    const now = Date.now();
    for (const [topic, { expiresAt }] of this.#pushUrls) {
      if (expiresAt <= now) this.#pushUrls.delete(topic);
    }
  }

  async close(): Promise<void> {}
}
