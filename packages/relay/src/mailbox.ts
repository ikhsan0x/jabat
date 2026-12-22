export interface StoredMessage {
  readonly id: number;
  readonly payload: string;
  readonly expiresAt: number;
}

export interface MailboxLimits {
  readonly maxMessagesPerTopic: number;
  readonly maxBytes: number;
}

/** What a message costs on top of its payload, roughly. Stops floods of tiny messages. */
const OVERHEAD_BYTES = 256;

/** Keeps messages in memory until their subscriber has handled them, or until they expire. */
export class Mailbox {
  readonly #limits: MailboxLimits;
  readonly #topics = new Map<string, Map<number, StoredMessage>>();
  #bytes = 0;
  #nextId = 0;

  constructor(limits: MailboxLimits) {
    this.#limits = limits;
  }

  /** Returns `null` when there is no room for the message. */
  add(topic: string, payload: string, ttlSeconds: number): StoredMessage | null {
    const size = payload.length + OVERHEAD_BYTES;
    const isFull = (): boolean =>
      this.#bytes + size > this.#limits.maxBytes ||
      (this.#topics.get(topic)?.size ?? 0) >= this.#limits.maxMessagesPerTopic;
    if (isFull()) {
      this.sweep();
      if (isFull()) return null;
    }
    const message = {
      id: this.#nextId++,
      payload,
      expiresAt: Date.now() + ttlSeconds * 1000,
    };
    const messages = this.#topics.get(topic) ?? new Map<number, StoredMessage>();
    this.#topics.set(topic, messages.set(message.id, message));
    this.#bytes += size;
    return message;
  }

  /** Returns the messages that are waiting, oldest first. */
  list(topic: string): StoredMessage[] {
    const now = Date.now();
    return [...(this.#topics.get(topic)?.values() ?? [])].filter(
      ({ expiresAt }) => expiresAt > now,
    );
  }

  remove(topic: string, id: number): void {
    const messages = this.#topics.get(topic);
    const message = messages?.get(id);
    if (!messages || !message) return;
    messages.delete(id);
    if (messages.size === 0) this.#topics.delete(topic);
    this.#bytes -= message.payload.length + OVERHEAD_BYTES;
  }

  /** Removes everything that has expired. */
  sweep(): void {
    const now = Date.now();
    for (const [topic, messages] of this.#topics) {
      for (const { id, expiresAt } of messages.values()) {
        if (expiresAt <= now) this.remove(topic, id);
      }
    }
  }
}
