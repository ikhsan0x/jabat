import {
  type ConnectTransport,
  JabatError,
  type TopicHandlers,
  type Transport,
} from "../src/index.ts";

interface Subscriber {
  readonly owner: Transport;
  readonly handlers: TopicHandlers;
}

/** An in-process relay that records traffic and can inject payloads, like a hostile one. */
export class MemoryRelay {
  readonly published: { topic: string; payload: string }[] = [];
  readonly #topics = new Map<string, Set<Subscriber>>();
  readonly #transports = new Set<Transport>();

  readonly connect: ConnectTransport = async () => {
    const closeHandlers: (() => void)[] = [];
    const transport: Transport = {
      subscribe: async (topic, handlers) => {
        const subscribers = this.#topics.get(topic) ?? new Set();
        this.#topics.set(topic, subscribers.add({ owner: transport, handlers }));
      },
      publish: async (topic, payload) => {
        this.published.push({ topic, payload });
        const others = this.#subscribers(topic).filter(({ owner }) => owner !== transport);
        if (others.length === 0) throw new JabatError("peer_offline", "Nobody is listening");
        for (const { handlers } of others) queueMicrotask(() => handlers.onMessage(payload));
      },
      onClose: (handler) => {
        closeHandlers.push(handler);
      },
      close: () => {
        if (!this.#transports.delete(transport)) return;
        for (const subscribers of this.#topics.values()) {
          for (const subscriber of subscribers) {
            if (subscriber.owner === transport) subscribers.delete(subscriber);
          }
          const [remaining] = subscribers;
          if (remaining && subscribers.size === 1) {
            queueMicrotask(() => remaining.handlers.onPeerLeft());
          }
        }
        for (const handler of closeHandlers) handler();
      },
    };
    this.#transports.add(transport);
    return transport;
  };

  get connections(): number {
    return this.#transports.size;
  }

  inject(topic: string, payload: string): void {
    for (const { handlers } of this.#subscribers(topic)) handlers.onMessage(payload);
  }

  shutDown(): void {
    for (const transport of [...this.#transports]) transport.close();
  }

  #subscribers(topic: string): Subscriber[] {
    return [...(this.#topics.get(topic) ?? [])];
  }
}
