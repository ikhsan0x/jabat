import { type ConnectTransport, JabatError, type Transport } from "../src/index.ts";
import type { PayloadHandler } from "../src/transport.ts";

interface Subscriber {
  readonly owner: Transport;
  readonly deliver: (id: number, payload: string) => void;
}

/** One app or wallet that can lose its connection, or be suspended by its phone. */
export interface Device {
  readonly connect: ConnectTransport;
  /** Cuts the connection. The device may connect again at once. */
  drop(): void;
  /** Cuts the connection, and lets nothing through until `wake`. */
  suspend(): void;
  wake(): void;
}

/** An in-process relay that records traffic and can inject payloads, like a hostile one. */
export class MemoryRelay {
  readonly published: { topic: string; payload: string; ttl: number }[] = [];
  readonly #subscribers = new Map<string, Set<Subscriber>>();
  readonly #mailbox = new Map<string, Map<number, string>>();
  readonly #transports = new Set<Transport>();
  #nextId = 0;
  /** Refuses new connections, like a relay that is being restarted. */
  isDown = false;

  readonly connect: ConnectTransport = async () => this.#createTransport();

  get connections(): number {
    return this.#transports.size;
  }

  /** How many messages nobody has confirmed yet. */
  get waiting(): number {
    return [...this.#mailbox.values()].reduce((total, messages) => total + messages.size, 0);
  }

  device(): Device {
    const transports = new Set<Transport>();
    let awake = Promise.resolve();
    let wake = () => {};
    const drop = () => {
      for (const transport of transports) transport.close();
      transports.clear();
    };
    return {
      connect: async () => {
        await awake;
        const transport = this.#createTransport();
        transports.add(transport);
        return transport;
      },
      drop,
      suspend: () => {
        awake = new Promise((resolve) => {
          wake = resolve;
        });
        drop();
      },
      wake: () => wake(),
    };
  }

  /** Sends a payload to whoever listens to the topic, without storing it. */
  inject(topic: string, payload: string): void {
    for (const { deliver } of this.#subscribers.get(topic) ?? []) deliver(-1, payload);
  }

  /** Loses every connection and every message, like a relay that crashed. */
  crash(): void {
    this.#mailbox.clear();
    for (const transport of [...this.#transports]) transport.close();
  }

  #createTransport(): Transport {
    if (this.isDown) throw new JabatError("relay_error", "Could not connect to the relay");
    const closeHandlers: (() => void)[] = [];
    const isOpen = () => this.#transports.has(transport);
    const assertOpen = () => {
      if (!isOpen()) throw new JabatError("disconnected", "Relay connection closed");
    };
    const transport: Transport = {
      subscribe: async (topic: string, handler: PayloadHandler) => {
        assertOpen();
        const deliver = (id: number, payload: string) => {
          if (isOpen()) handler(payload, () => isOpen() && this.#mailbox.get(topic)?.delete(id));
        };
        const subscribers = this.#subscribers.get(topic) ?? new Set();
        this.#subscribers.set(topic, subscribers.add({ owner: transport, deliver }));
        for (const [id, payload] of this.#mailbox.get(topic) ?? []) deliver(id, payload);
      },
      publish: async (topic, payload, ttl) => {
        assertOpen();
        this.published.push({ topic, payload, ttl });
        const id = this.#nextId++;
        const messages = this.#mailbox.get(topic) ?? new Map<number, string>();
        this.#mailbox.set(topic, messages.set(id, payload));
        for (const { deliver } of this.#subscribers.get(topic) ?? []) {
          queueMicrotask(() => deliver(id, payload));
        }
      },
      notify: async () => assertOpen(),
      ping: async () => assertOpen(),
      onClose: (handler) => {
        if (isOpen()) closeHandlers.push(handler);
        else queueMicrotask(handler);
      },
      close: () => {
        if (!this.#transports.delete(transport)) return;
        for (const subscribers of this.#subscribers.values()) {
          for (const subscriber of subscribers) {
            if (subscriber.owner === transport) subscribers.delete(subscriber);
          }
        }
        for (const handler of closeHandlers) handler();
      },
    };
    this.#transports.add(transport);
    return transport;
  }
}
