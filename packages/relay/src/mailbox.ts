export interface StoredMessage {
  readonly id: number;
  readonly payload: string;
  readonly expiresAt: number;
  /** Who takes up the memory. */
  readonly sender: string;
}

export interface MailboxLimits {
  readonly maxMessagesPerTopic: number;
  readonly maxBytes: number;
  readonly maxBytesPerSender: number;
}

/** What a message costs on top of its payload, roughly. Stops floods of tiny messages. */
const OVERHEAD_BYTES = 256;

export function messageSize(payload: string): number {
  return payload.length + OVERHEAD_BYTES;
}

/** Keeps messages in memory until their subscriber has handled them, or until they expire. */
export class Mailbox {
  readonly #limits: MailboxLimits;
  readonly #topics = new Map<string, Map<number, StoredMessage>>();
  /** How much the messages of each sender take up. */
  readonly #bytesOf = new Map<string, number>();
  #bytes = 0;
  #nextId = 0;

  constructor(limits: MailboxLimits) {
    this.#limits = limits;
  }

  /** Returns `null` when there is no room for the message. */
  add(topic: string, payload: string, ttlSeconds: number, sender: string): StoredMessage | null {
    const size = messageSize(payload);
    const isFull = (): boolean =>
      this.#bytes + size > this.#limits.maxBytes ||
      (this.#bytesOf.get(sender) ?? 0) + size > this.#limits.maxBytesPerSender ||
      (this.#topics.get(topic)?.size ?? 0) >= this.#limits.maxMessagesPerTopic;
    if (isFull()) {
      this.sweep();
      if (isFull()) return null;
    }
    const message = {
      id: this.#nextId++,
      payload,
      expiresAt: Date.now() + ttlSeconds * 1000,
      sender,
    };
    const messages = this.#topics.get(topic) ?? new Map<number, StoredMessage>();
    this.#topics.set(topic, messages.set(message.id, message));
    this.#count(sender, size);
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
    this.#count(message.sender, -messageSize(message.payload));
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

  #count(sender: string, size: number): void {
    this.#bytes += size;
    const bytes = (this.#bytesOf.get(sender) ?? 0) + size;
    if (bytes > 0) this.#bytesOf.set(sender, bytes);
    else this.#bytesOf.delete(sender);
  }
}
