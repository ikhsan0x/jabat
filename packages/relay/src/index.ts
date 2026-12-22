import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { parseClientFrame, type RelayErrorCode, type RelayFrame } from "@jabat/core/protocol";
import { type WebSocket, WebSocketServer } from "ws";

export interface RelayOptions {
  /** Defaults to `127.0.0.1`, which only this machine can reach. */
  readonly host?: string;
  /** Defaults to 8787. Use 0 to pick a free port. */
  readonly port?: number;
  /** Closes connections that send a larger frame. Defaults to 64 KiB. */
  readonly maxPayloadBytes?: number;
  /** Defaults to 16. */
  readonly maxTopicsPerClient?: number;
  /** How often to check that clients are still there. Defaults to 30 seconds. */
  readonly heartbeatMs?: number;
}

export interface Relay {
  readonly url: string;
  close(): Promise<void>;
}

/** How many maximum-size frames may wait for a slow client before it is dropped. */
const MAX_QUEUED_FRAMES = 16;

/**
 * Starts a relay that forwards encrypted payloads between the subscribers of a topic.
 *
 * It stores nothing and logs nothing. Put it behind a reverse proxy that terminates TLS.
 */
export async function startRelay(options: RelayOptions = {}): Promise<Relay> {
  const { host = "127.0.0.1", port = 8787, heartbeatMs = 30_000 } = options;
  const { maxPayloadBytes = 64 * 1024, maxTopicsPerClient = 16 } = options;
  const topics = new Map<string, Set<WebSocket>>();
  const responsive = new WeakSet<WebSocket>();

  const server = createServer((request, response) => {
    const isHealthCheck = request.method === "GET" && request.url === "/health";
    response.writeHead(isHealthCheck ? 200 : 404, { "content-type": "application/json" });
    response.end(JSON.stringify({ status: isHealthCheck ? "ok" : "not_found" }));
  });
  const sockets = new WebSocketServer({ server, maxPayload: maxPayloadBytes });

  const send = (socket: WebSocket, frame: RelayFrame): void => {
    if (socket.bufferedAmount > maxPayloadBytes * MAX_QUEUED_FRAMES) socket.terminate();
    else socket.send(JSON.stringify(frame));
  };

  sockets.on("connection", (socket) => {
    const subscriptions = new Set<string>();
    responsive.add(socket);
    socket.on("pong", () => responsive.add(socket));
    // The `close` event always follows, and does the cleanup.
    socket.on("error", () => {});
    socket.on("close", () => {
      for (const topic of subscriptions) {
        const subscribers = topics.get(topic);
        if (!subscribers) continue;
        subscribers.delete(socket);
        const [remaining] = subscribers;
        if (!remaining) topics.delete(topic);
        else if (subscribers.size === 1) send(remaining, { type: "peer_left", topic });
      }
    });

    socket.on("message", (data, isBinary) => {
      const frame = isBinary ? null : parseClientFrame(data.toString());
      const refuse = (code: RelayErrorCode): void => {
        send(socket, { type: "error", id: frame?.id ?? null, code });
      };
      if (!frame) return refuse("invalid_frame");
      const { id, topic } = frame;

      if (frame.type === "subscribe") {
        if (!subscriptions.has(topic) && subscriptions.size >= maxTopicsPerClient) {
          return refuse("too_many_topics");
        }
        subscriptions.add(topic);
        topics.set(topic, (topics.get(topic) ?? new Set()).add(socket));
        return send(socket, { type: "ack", id });
      }

      if (!subscriptions.has(topic)) return refuse("not_subscribed");
      const peers = [...(topics.get(topic) ?? [])].filter((peer) => peer !== socket);
      if (peers.length === 0) return refuse("peer_offline");
      for (const peer of peers) send(peer, { type: "message", topic, payload: frame.payload });
      send(socket, { type: "ack", id });
    });
  });

  const heartbeat = setInterval(() => {
    for (const socket of sockets.clients) {
      if (!responsive.delete(socket)) socket.terminate();
      else socket.ping();
    }
  }, heartbeatMs);

  await new Promise<void>((resolve, reject) => {
    // The WebSocket server passes on the errors of the HTTP server, such as a port in use.
    sockets.once("error", reject);
    server.listen(port, host, () => {
      sockets.off("error", reject);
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
