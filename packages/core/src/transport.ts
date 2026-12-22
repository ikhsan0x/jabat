import { JabatError } from "./errors.ts";
import { type ClientFrame, parseRelayFrame, type RelayErrorCode } from "./protocol.ts";

export interface TopicHandlers {
  onMessage(payload: string): void;
  /** Every other subscriber of the topic is gone. */
  onPeerLeft(): void;
}

/** Carries opaque payloads between the peers. Implement it to replace the relay. */
export interface Transport {
  /** Resolves once messages published to the topic are certain to reach the handlers. */
  subscribe(topic: string, handlers: TopicHandlers): Promise<void>;
  /** Rejects with `peer_offline` when nobody else is subscribed to the topic. */
  publish(topic: string, payload: string): Promise<void>;
  /** Calls the handler once, when the transport closes for whatever reason. */
  onClose(handler: () => void): void;
  close(): void;
}

export type ConnectTransport = (relayUrl: string) => Promise<Transport>;

const CONNECT_TIMEOUT_MS = 10_000;

interface PendingFrame {
  resolve(): void;
  reject(error: JabatError): void;
}

/** Talks to a relay over the runtime's built-in `WebSocket`. */
export class WebSocketTransport implements Transport {
  readonly #socket: WebSocket;
  readonly #handlers = new Map<string, TopicHandlers>();
  readonly #pending = new Map<number, PendingFrame>();
  readonly #closeHandlers: (() => void)[] = [];
  #nextId = 0;

  private constructor(socket: WebSocket) {
    this.#socket = socket;
    socket.addEventListener("message", (event) => {
      if (typeof event.data === "string") this.#receive(event.data);
    });
    socket.addEventListener("close", () => {
      for (const frame of this.#pending.values()) {
        frame.reject(new JabatError("disconnected", "Relay connection closed"));
      }
      this.#pending.clear();
      for (const handler of this.#closeHandlers.splice(0)) handler();
    });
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

  async subscribe(topic: string, handlers: TopicHandlers): Promise<void> {
    this.#handlers.set(topic, handlers);
    await this.#send((id) => ({ type: "subscribe", id, topic }));
  }

  publish(topic: string, payload: string): Promise<void> {
    return this.#send((id) => ({ type: "publish", id, topic, payload }));
  }

  onClose(handler: () => void): void {
    this.#closeHandlers.push(handler);
  }

  close(): void {
    this.#socket.close();
  }

  #send(createFrame: (id: number) => ClientFrame): Promise<void> {
    return new Promise((resolve, reject) => {
      if (this.#socket.readyState !== WebSocket.OPEN) {
        reject(new JabatError("disconnected", "Relay connection closed"));
        return;
      }
      const id = this.#nextId++;
      this.#pending.set(id, { resolve, reject });
      this.#socket.send(JSON.stringify(createFrame(id)));
    });
  }

  #receive(raw: string): void {
    const frame = parseRelayFrame(raw);
    if (!frame) return;
    if (frame.type === "message") {
      this.#handlers.get(frame.topic)?.onMessage(frame.payload);
      return;
    }
    if (frame.type === "peer_left") {
      this.#handlers.get(frame.topic)?.onPeerLeft();
      return;
    }
    if (frame.id === null) return;
    const pending = this.#pending.get(frame.id);
    this.#pending.delete(frame.id);
    if (frame.type === "ack") pending?.resolve();
    else pending?.reject(toError(frame.code));
  }
}

function toError(code: RelayErrorCode): JabatError {
  return code === "peer_offline"
    ? new JabatError("peer_offline", "The other side is not connected")
    : new JabatError("relay_error", `Relay refused the message: ${code}`);
}
