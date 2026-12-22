import { createServer, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";
import { parseClientFrame, type RelayErrorCode, type RelayFrame } from "@jabat/core/protocol";
import { type WebSocket, WebSocketServer } from "ws";
import { addressKey, Clients } from "./clients.ts";
import { Mailbox, type StoredMessage } from "./mailbox.ts";

export interface RelayOptions {
  /** Defaults to `127.0.0.1`, which only this machine can reach. */
  readonly host?: string;
  /** Defaults to 8787. Use 0 to pick a free port. */
  readonly port?: number;
  /** Closes connections that send a larger frame. Defaults to 64 KiB. */
  readonly maxPayloadBytes?: number;
  /** Defaults to 16. */
  readonly maxTopicsPerClient?: number;
  /** Messages that can wait for one absent subscriber. Defaults to 64. */
  readonly maxStoredPerTopic?: number;
  /** Memory for all waiting messages together. Defaults to 64 MiB. */
  readonly maxStoredBytes?: number;
  /** The part of that memory that one address may use. Defaults to 4 MiB. */
  readonly maxStoredBytesPerAddress?: number;
  /** Connections of all clients together. Defaults to 10,000. */
  readonly maxConnections?: number;
  /**
   * Open connections per address. Defaults to 256, because everyone on the same mobile network or
   * in the same office can share one address.
   */
  readonly maxConnectionsPerAddress?: number;
  /** New connections per address and minute. Defaults to 300. */
  readonly connectionsPerMinute?: number;
  /** Frames per address and second, on average. Defaults to 50. */
  readonly framesPerSecond?: number;
  /**
   * The request header in which a reverse proxy passes on the client's address, such as
   * `x-real-ip`. Set it only if every connection comes through a proxy that overwrites the header.
   * Otherwise clients can invent an address, and get around the limits.
   */
  readonly clientAddressHeader?: string;
  /** How often to check that clients are still there. Defaults to 30 seconds. */
  readonly heartbeatMs?: number;
}

export interface Relay {
  readonly url: string;
  close(): Promise<void>;
}

/** How many maximum-size frames may wait for a slow client, on top of what it had stored. */
const EXTRA_QUEUED_FRAMES = 16;
/** The WebSocket close code for a server that is overloaded. */
const TRY_AGAIN_LATER = 1013;

/**
 * Starts a relay that delivers encrypted payloads to the subscribers of a topic.
 *
 * It keeps a payload in memory until a subscriber has handled it, or until it expires. It writes
 * nothing to disk and logs nothing. Put it behind a reverse proxy that terminates TLS.
 */
export async function startRelay(options: RelayOptions = {}): Promise<Relay> {
  const { host = "127.0.0.1", port = 8787, heartbeatMs = 30_000 } = options;
  const { maxPayloadBytes = 64 * 1024, maxTopicsPerClient = 16 } = options;
  const { maxStoredPerTopic = 64, maxStoredBytes = 64 * 1024 * 1024 } = options;
  const { maxStoredBytesPerAddress = 4 * 1024 * 1024, maxConnections = 10_000 } = options;
  const { maxConnectionsPerAddress = 256, connectionsPerMinute = 300 } = options;
  const { framesPerSecond = 50 } = options;
  const clientAddressHeader = options.clientAddressHeader?.toLowerCase();
  const mailbox = new Mailbox({
    maxMessagesPerTopic: maxStoredPerTopic,
    maxBytes: maxStoredBytes,
    maxBytesPerSender: maxStoredBytesPerAddress,
  });
  const clients = new Clients({
    maxConnections: maxConnectionsPerAddress,
    connectionsPerMinute,
    framesPerSecond,
  });
  const maxQueuedBytes = maxPayloadBytes * (maxStoredPerTopic + EXTRA_QUEUED_FRAMES);
  const topics = new Map<string, Set<WebSocket>>();
  const responsive = new WeakSet<WebSocket>();

  const server = createServer((request, response) => {
    const isHealthCheck = request.method === "GET" && request.url === "/health";
    response.writeHead(isHealthCheck ? 200 : 404, { "content-type": "application/json" });
    response.end(JSON.stringify({ status: isHealthCheck ? "ok" : "not_found" }));
  });
  const sockets = new WebSocketServer({ noServer: true, maxPayload: maxPayloadBytes });

  const addressOf = (request: IncomingMessage): string => {
    if (clientAddressHeader) {
      // With several values, the last one was added by the proxy that is closest to the relay.
      const value = String(request.headers[clientAddressHeader] ?? "").split(",");
      const key = addressKey(value.at(-1));
      if (key) return key;
    }
    return addressKey(request.socket.remoteAddress) ?? "unknown";
  };

  // Refuses before the WebSocket exists, which is when it costs the least.
  server.on("upgrade", (request, socket, head) => {
    socket.on("error", () => {});
    const address = addressOf(request);
    const isFull = sockets.clients.size >= maxConnections;
    if (isFull || !clients.connect(address)) {
      const status = isFull ? "503 Service Unavailable" : "429 Too Many Requests";
      socket.end(`HTTP/1.1 ${status}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
      return;
    }
    socket.on("close", () => clients.disconnect(address));
    sockets.handleUpgrade(request, socket, head, (webSocket) => {
      sockets.emit("connection", webSocket, address);
    });
  });

  const send = (socket: WebSocket, frame: RelayFrame): void => {
    if (socket.bufferedAmount > maxQueuedBytes) socket.terminate();
    else socket.send(JSON.stringify(frame));
  };

  const deliver = (socket: WebSocket, topic: string, { id, payload }: StoredMessage): void => {
    send(socket, { type: "message", topic, message: id, payload });
  };

  sockets.on("connection", (socket: WebSocket, address: string) => {
    const subscriptions = new Set<string>();
    responsive.add(socket);
    socket.on("pong", () => responsive.add(socket));
    // The `close` event always follows, and does the cleanup.
    socket.on("error", () => {});
    socket.on("close", () => {
      for (const topic of subscriptions) {
        const subscribers = topics.get(topic);
        subscribers?.delete(socket);
        if (subscribers?.size === 0) topics.delete(topic);
      }
    });

    socket.on("message", (data, isBinary) => {
      if (!clients.send(address)) {
        // The client comes back after a pause, and sends again what was not acknowledged.
        socket.close(TRY_AGAIN_LATER);
        return;
      }
      const frame = isBinary ? null : parseClientFrame(data.toString());
      if (!frame) {
        send(socket, { type: "error", id: null, code: "invalid_frame" });
        return;
      }
      if (frame.type === "received") {
        // Only a subscriber can have received it.
        if (subscriptions.has(frame.topic)) mailbox.remove(frame.topic, frame.message);
        return;
      }

      const { id } = frame;
      const refuse = (code: RelayErrorCode): void => send(socket, { type: "error", id, code });
      if (frame.type === "subscribe") {
        const { topic } = frame;
        if (!subscriptions.has(topic) && subscriptions.size >= maxTopicsPerClient) {
          return refuse("too_many_topics");
        }
        subscriptions.add(topic);
        topics.set(topic, (topics.get(topic) ?? new Set()).add(socket));
        for (const message of mailbox.list(topic)) deliver(socket, topic, message);
      } else if (frame.type === "publish") {
        const { topic, payload, ttl } = frame;
        const message = mailbox.add(topic, payload, ttl, address);
        if (!message) return refuse("mailbox_full");
        for (const subscriber of topics.get(topic) ?? []) deliver(subscriber, topic, message);
      }
      send(socket, { type: "ack", id });
    });
  });

  const heartbeat = setInterval(() => {
    mailbox.sweep();
    clients.sweep();
    for (const socket of sockets.clients) {
      if (!responsive.delete(socket)) socket.terminate();
      else socket.ping();
    }
  }, heartbeatMs);

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, host, () => {
      server.off("error", reject);
      resolve();
    });
  }).catch((error: unknown) => {
    clearInterval(heartbeat);
    throw error;
  });

  const address = server.address() as AddressInfo;
  const hostname = address.family === "IPv6" ? `[${address.address}]` : address.address;
  return {
    url: `ws://${hostname}:${address.port}`,
    close: () =>
      new Promise((resolve) => {
        clearInterval(heartbeat);
        for (const socket of sockets.clients) socket.terminate();
        sockets.close();
        server.close(() => resolve());
        server.closeAllConnections();
      }),
  };
}
