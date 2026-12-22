import { JabatError } from "./errors.ts";
import { type ClientFrame, parseRelayFrame } from "./protocol.ts";

/**
 * Receives a payload. Call `confirm` once it is handled, or the relay delivers it again.
 */
export type PayloadHandler = (payload: string, confirm: () => void) => void;

/** One connection to a relay. Implement it to replace the relay. */
export interface Transport {
  /** Resolves after every payload that was waiting has reached the handler. */
  subscribe(topic: string, handler: PayloadHandler): Promise<void>;
  /** Resolves once the relay has the payload, which it keeps for `ttl` seconds. */
  publish(topic: string, payload: string, ttl: number): Promise<void>;
  /**
   * Asks the relay to send a POST request to the URL when a message waits in the topic. Rejects if
   * the relay does not allow the URL.
   */
  notify(topic: string, url: string, ttl: number): Promise<void>;
  /** Resolves if the relay still answers. */
  ping(): Promise<void>;
  /** Calls the handler once, when the transport closes, or soon if it already has. */
  onClose(handler: () => void): void;
  close(): void;
}

export type ConnectTransport = (relayUrl: string) => Promise<Transport>;

const CONNECT_TIMEOUT_MS = 10_000;
/** A connection can look open long after the network is gone. Silence for this long ends it. */
const ANSWER_TIMEOUT_MS = 10_000;

interface PendingFrame {
  resolve(): void;
  reject(error: JabatError): void;
}

/** Talks to a relay over the runtime's built-in `WebSocket`. */
export class WebSocketTransport implements Transport {
  readonly #socket: WebSocket;
  readonly #handlers = new Map<string, PayloadHandler>();
  readonly #pending = new Map<number, PendingFrame>();
  readonly #closeHandlers: (() => void)[] = [];
  #nextId = 0;
  #closed = false;

  private constructor(socket: WebSocket) {
    this.#socket = socket;
    socket.addEventListener("message", (event) => {
      if (typeof event.data === "string") this.#receive(event.data);
    });
    socket.addEventListener("close", () => this.close());
  }

  static connect(relayUrl: string): Promise<WebSocketTransport> {
    return new Promise((resolve, reject) => {
      const socket = new WebSocket(relayUrl);
      const fail = (message: string): void => {
        clearTimeout(timer);
        socket.close();
        reject(new JabatError("relay_error", message));
      };
      const timer = setTimeout(() => fail("Timed out connecting to the relay"), CONNECT_TIMEOUT_MS);
      socket.addEventListener("error", () => fail("Could not connect to the relay"), {
        once: true,
      });
      socket.addEventListener(
        "open",
        () => {
          clearTimeout(timer);
          resolve(new WebSocketTransport(socket));
        },
        { once: true },
      );
    });
  }

  async subscribe(topic: string, handler: PayloadHandler): Promise<void> {
    this.#handlers.set(topic, handler);
    await this.#ask((id) => ({ type: "subscribe", id, topic }));
  }

  publish(topic: string, payload: string, ttl: number): Promise<void> {
    return this.#ask((id) => ({ type: "publish", id, topic, payload, ttl }));
  }

  notify(topic: string, url: string, ttl: number): Promise<void> {
    return this.#ask((id) => ({ type: "notify", id, topic, url, ttl }));
  }

  ping(): Promise<void> {
    return this.#ask((id) => ({ type: "ping", id }));
  }

  onClose(handler: () => void): void {
    if (this.#closed) queueMicrotask(handler);
    else this.#closeHandlers.push(handler);
  }

  close(): void {
    if (this.#closed) return;
    this.#closed = true;
    // Does not wait for the socket's own event, which can take minutes on a dead network.
    this.#socket.close();
    for (const frame of this.#pending.values()) {
      frame.reject(new JabatError("disconnected", "Relay connection closed"));
    }
    this.#pending.clear();
    this.#handlers.clear();
    for (const handler of this.#closeHandlers.splice(0)) handler();
  }

  /** Sends a frame that the relay answers. */
  #ask(createFrame: (id: number) => ClientFrame): Promise<void> {
    return new Promise((resolve, reject) => {
      const id = this.#nextId++;
      const timer = setTimeout(() => this.close(), ANSWER_TIMEOUT_MS);
      const settle = <T extends unknown[]>(callback: (...args: T) => void) => {
        return (...args: T): void => {
          clearTimeout(timer);
          this.#pending.delete(id);
          callback(...args);
        };
      };
      const pending: PendingFrame = { resolve: settle(resolve), reject: settle(reject) };
      if (this.#send(createFrame(id))) this.#pending.set(id, pending);
      else pending.reject(new JabatError("disconnected", "Relay connection closed"));
    });
  }

  #send(frame: ClientFrame): boolean {
    if (this.#closed || this.#socket.readyState !== WebSocket.OPEN) return false;
    this.#socket.send(JSON.stringify(frame));
    return true;
  }

  #receive(raw: string): void {
    const frame = parseRelayFrame(raw);
    if (!frame) return;
    if (frame.type === "message") {
      const { topic, message, payload } = frame;
      this.#handlers.get(topic)?.(payload, () => {
        this.#send({ type: "received", topic, message });
      });
      return;
    }
    if (frame.id === null) return;
    const pending = this.#pending.get(frame.id);
    if (frame.type === "ack") pending?.resolve();
    else {
      pending?.reject(new JabatError("relay_error", `Relay refused the message: ${frame.code}`));
    }
  }
}
