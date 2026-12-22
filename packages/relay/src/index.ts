import { createServer, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";
import {
  type ClientFrame,
  parseClientFrame,
  type RelayErrorCode,
  type RelayFrame,
} from "@jabat/core/protocol";
import { type WebSocket, WebSocketServer } from "ws";
import { addressKey, Clients } from "./clients.ts";
import type { MailboxLimits } from "./mailbox.ts";
import { PushNotifier } from "./push.ts";
import { MemoryStore, type MessageHandler, type Store } from "./store.ts";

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
  /**
   * Keeps waiting messages in Redis instead of in memory, such as `redis://localhost:6379`. They
   * then survive a restart, and several relays with the same Redis work as one.
   */
  readonly redisUrl?: string;
  /**
   * Host names of push services that wallets may use, such as `push.wallet.example`. Defaults to
   * none, which turns notifications off.
   */
  readonly pushHosts?: readonly string[];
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
 * It keeps a payload until a subscriber has handled it, or until it expires: in memory, or in Redis
 * if there is one. It logs nothing about clients. Put it behind a reverse proxy that terminates TLS.
 */
export async function startRelay(options: RelayOptions = {}): Promise<Relay> {
  const { host = "127.0.0.1", port = 8787, heartbeatMs = 30_000 } = options;
  const { maxPayloadBytes = 64 * 1024, maxTopicsPerClient = 16 } = options;
  const { maxStoredPerTopic = 64, maxStoredBytes = 64 * 1024 * 1024 } = options;
  const { maxStoredBytesPerAddress = 4 * 1024 * 1024, maxConnections = 10_000 } = options;
  const { maxConnectionsPerAddress = 256, connectionsPerMinute = 300 } = options;
  const { framesPerSecond = 50 } = options;
  const clientAddressHeader = options.clientAddressHeader?.toLowerCase();
  const limits: MailboxLimits = {
    maxMessagesPerTopic: maxStoredPerTopic,
    maxBytes: maxStoredBytes,
    maxBytesPerSender: maxStoredBytesPerAddress,
  };
  const store = await createStore(options.redisUrl, limits);
  const push = new PushNotifier(store, options.pushHosts ?? []);
  const clients = new Clients({
    maxConnections: maxConnectionsPerAddress,
    connectionsPerMinute,
    framesPerSecond,
  });
  const maxQueuedBytes = maxPayloadBytes * (maxStoredPerTopic + EXTRA_QUEUED_FRAMES);
  const responsive = new WeakSet<WebSocket>();

  const server = createServer((request, response) => {
    const isHealthCheck = request.method === "GET" && request.url === "/health";
    const [code, status] = !isHealthCheck
      ? [404, "not_found"]
      : store.isReady
        ? [200, "ok"]
        : [503, "store_unavailable"];
    response.writeHead(code, { "content-type": "application/json" });
    response.end(JSON.stringify({ status }));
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

  sockets.on("connection", (socket: WebSocket, address: string) => {
    /** The topics of this client, with the functions that stop listening to them. */
    const subscriptions = new Map<string, Promise<() => Promise<void>>>();
    let work: Promise<void> = Promise.resolve();
    responsive.add(socket);
    socket.on("pong", () => responsive.add(socket));
    // The `close` event always follows, and does the cleanup.
    socket.on("error", () => {});
    socket.on("close", () => {
      for (const listening of subscriptions.values()) {
        listening.then((stop) => stop()).catch(() => {});
      }
      subscriptions.clear();
    });

    const deliverFrom =
      (topic: string): MessageHandler =>
      ({ id, payload }) => {
        if (socket.readyState !== socket.OPEN) return;
        send(socket, { type: "message", topic, message: id, payload });
      };

    /** Returns why the frame was refused, or `null` when it was handled. */
    const handle = async (frame: ClientFrame): Promise<RelayErrorCode | null> => {
      switch (frame.type) {
        case "ping":
          return null;
        case "received":
          // Only a subscriber can have received it.
          if (subscriptions.has(frame.topic)) await store.remove(frame.topic, frame.message);
          return null;
        case "subscribe": {
          const { topic } = frame;
          if (!subscriptions.has(topic)) {
            if (subscriptions.size >= maxTopicsPerClient) return "too_many_topics";
            if (socket.readyState !== socket.OPEN) return null;
            // Listens first, so that no message can fall between the two steps. One that arrives
            // right now may come twice, which clients expect.
            const listening = store.listen(topic, deliverFrom(topic));
            subscriptions.set(topic, listening);
            await listening;
          }
          for (const message of await store.list(topic)) deliverFrom(topic)(message);
          return null;
        }
        case "publish": {
          const { topic, payload, ttl } = frame;
          const added = await store.add(topic, payload, ttl, address);
          if (!added) return "mailbox_full";
          push.announce(topic, added.id, added.hasListener);
          return null;
        }
        case "notify": {
          const { topic, url, ttl } = frame;
          // Only the owner of an inbox can have itself notified about it.
          if (!subscriptions.has(topic) || !push.isAllowed(url)) return "push_not_allowed";
          await store.setPushUrl(topic, url, ttl);
          return null;
        }
      }
    };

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
      // One at a time, so that frames take effect in the order in which they were sent.
      work = work.then(async () => {
        try {
          const code = await handle(frame);
          if (frame.type === "received" || socket.readyState !== socket.OPEN) return;
          const { id } = frame;
          send(socket, code ? { type: "error", id, code } : { type: "ack", id });
        } catch {
          // The store is away. As above, the client will try again.
          socket.close(TRY_AGAIN_LATER);
        }
      });
    });
  });

  const heartbeat = setInterval(() => {
    store.sweep();
    clients.sweep();
    push.sweep();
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
  }).catch(async (error: unknown) => {
    clearInterval(heartbeat);
    await store.close();
    throw error;
  });

  const address = server.address() as AddressInfo;
  const hostname = address.family === "IPv6" ? `[${address.address}]` : address.address;
  return {
    url: `ws://${hostname}:${address.port}`,
    close: () =>
      new Promise<void>((resolve) => {
        clearInterval(heartbeat);
        for (const socket of sockets.clients) socket.terminate();
        sockets.close();
        server.close(() => resolve());
        server.closeAllConnections();
      }).then(() => store.close()),
  };
}

async function createStore(redisUrl: string | undefined, limits: MailboxLimits): Promise<Store> {
  if (!redisUrl) return new MemoryStore(limits);
  const { RedisStore } = await import("./redis-store.ts");
  return RedisStore.connect(redisUrl, limits);
}
