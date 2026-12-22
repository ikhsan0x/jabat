import {
  type AppSession,
  type ConnectTransport,
  createPairing,
  openPairing,
  type RequestHandler,
  resumeAppSession,
  type WalletSession,
  WebSocketTransport,
} from "@jabat/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { WebSocket as RawSocket } from "ws";
import { type Relay, startRelay } from "../src/index.ts";

const topic = "a".repeat(64);
const account = "eip155:1:0x1111111111111111111111111111111111111111";
const request = { chainId: "eip155:1", method: "personal_sign", params: ["0x00"] };

let relay: Relay;

beforeEach(async () => {
  relay = await startRelay({
    port: 0,
    maxPayloadBytes: 4096,
    maxTopicsPerClient: 2,
    maxStoredPerTopic: 3,
  });
});

afterEach(() => relay.close());

/** Connects to the relay, and can cut every connection it made. */
function cuttable(): { connect: ConnectTransport; cut: () => void } {
  const transports: WebSocketTransport[] = [];
  return {
    connect: async (url) => {
      const transport = await WebSocketTransport.connect(url);
      transports.push(transport);
      return transport;
    },
    cut: () => {
      for (const transport of transports.splice(0)) transport.close();
    },
  };
}

async function connect(
  onRequest: RequestHandler,
  app: ConnectTransport = WebSocketTransport.connect,
  wallet: ConnectTransport = WebSocketTransport.connect,
): Promise<{ app: AppSession; wallet: WalletSession }> {
  const pairing = await createPairing({
    relayUrl: relay.url,
    metadata: { name: "Example", url: "https://app.example" },
    chains: ["eip155:1"],
    connectTransport: app,
  });
  const proposal = await openPairing(pairing.uri, { connectTransport: wallet });
  const session = await proposal.approve({ accounts: [account], onRequest });
  return { app: await pairing.approval, wallet: session };
}

/** Sends raw data, as a misbehaving client could, and returns the relay's first answer. */
async function sendRaw(data: string | Buffer): Promise<unknown> {
  const socket = new RawSocket(relay.url);
  try {
    return await new Promise((resolve, reject) => {
      socket.on("open", () => socket.send(data));
      socket.on("message", (message) => resolve(JSON.parse(message.toString())));
      socket.on("close", (code) => resolve({ closed: code }));
      socket.on("error", reject);
    });
  } finally {
    socket.terminate();
  }
}

describe("a session over a real relay", () => {
  it("connects, signs and disconnects", async () => {
    const { app, wallet } = await connect(({ method }) => `${method} done`);
    const onDisconnect = vi.fn();
    app.onDisconnect(onDisconnect);
    await expect(app.request(request)).resolves.toBe("personal_sign done");
    await wallet.disconnect();
    await vi.waitFor(() => expect(onDisconnect).toHaveBeenCalledOnce());
  });

  it("survives both connections being cut while the user decides", async () => {
    const browser = cuttable();
    const phone = cuttable();
    let decide: (answer: string) => void = () => {};
    const onRequest = vi.fn(
      () =>
        new Promise<string>((resolve) => {
          decide = resolve;
        }),
    );
    const { app } = await connect(onRequest, browser.connect, phone.connect);
    const answer = app.request(request);
    await vi.waitFor(() => expect(onRequest).toHaveBeenCalledOnce());
    browser.cut();
    phone.cut();
    decide("signed");
    await expect(answer).resolves.toBe("signed");
    expect(onRequest).toHaveBeenCalledOnce();
    await app.disconnect();
  });

  it("survives a restart of the relay", async () => {
    const { app } = await connect(() => "signed");
    const port = Number(new URL(relay.url.replace("ws:", "http:")).port);
    await relay.close();
    const answer = app.request(request);
    relay = await startRelay({ port });
    await expect(answer).resolves.toBe("signed");
    await app.disconnect();
  });

  it("tells an app that was closed that the wallet disconnected", async () => {
    const { app, wallet } = await connect(() => null);
    const saved = app.save();
    app.close();
    await wallet.disconnect();
    const onDisconnect = vi.fn();
    resumeAppSession(saved).onDisconnect(onDisconnect);
    await vi.waitFor(() => expect(onDisconnect).toHaveBeenCalledOnce());
  });
});

describe("relay", () => {
  const open = () => WebSocketTransport.connect(relay.url);

  it("keeps a message until a subscriber confirms it", async () => {
    const sender = await open();
    await sender.publish(topic, "x", 60);

    const received: string[] = [];
    const careless = await open();
    await careless.subscribe(topic, (payload) => received.push(`careless ${payload}`));
    // What was waiting has arrived by the time the subscription is acknowledged.
    expect(received).toEqual(["careless x"]);
    careless.close();

    const careful = await open();
    await careful.subscribe(topic, (payload, confirm) => {
      received.push(`careful ${payload}`);
      confirm();
    });
    await careful.ping();
    const late = await open();
    await late.subscribe(topic, (payload) => received.push(`late ${payload}`));
    expect(received).toEqual(["careless x", "careful x"]);
    for (const transport of [sender, careful, late]) transport.close();
  });

  it("delivers only to subscribers of the topic", async () => {
    const [sender, subscriber, outsider] = [await open(), await open(), await open()];
    const received: string[] = [];
    await subscriber.subscribe(topic, (payload) => received.push(payload));
    await outsider.subscribe("b".repeat(64), () => received.push("outsider"));
    await sender.publish(topic, "x", 60);
    await vi.waitFor(() => expect(received).toEqual(["x"]));
    for (const transport of [sender, subscriber, outsider]) transport.close();
  });

  it("does not let strangers remove messages", async () => {
    const [sender, stranger] = [await open(), new RawSocket(relay.url)];
    await sender.publish(topic, "x", 60);
    await new Promise((resolve) => stranger.on("open", resolve));
    for (let message = 0; message < 5; message++) {
      stranger.send(JSON.stringify({ type: "received", topic, message }));
    }
    stranger.send(JSON.stringify({ type: "ping", id: 0 }));
    await new Promise((resolve) => stranger.on("message", resolve));
    const onMessage = vi.fn();
    await sender.subscribe(topic, onMessage);
    expect(onMessage).toHaveBeenCalledOnce();
    sender.close();
    stranger.terminate();
  });

  it("limits topics, and messages that nobody picks up", async () => {
    const client = await open();
    await client.subscribe("1".repeat(64), () => {});
    await client.subscribe("2".repeat(64), () => {});
    await expect(client.subscribe("3".repeat(64), () => {})).rejects.toThrow("too_many_topics");
    await expect(client.subscribe("1".repeat(64), () => {})).resolves.toBeUndefined();
    for (let count = 0; count < 3; count++) await client.publish(topic, "x", 60);
    await expect(client.publish(topic, "x", 60)).rejects.toThrow("mailbox_full");
    client.close();
  });

  it("turns away addresses that open too many connections", async () => {
    const strict = await startRelay({
      port: 0,
      maxConnectionsPerAddress: 1,
      clientAddressHeader: "X-Real-IP",
    });
    /** Connects as the proxy would on behalf of the address. Returns the HTTP status. */
    const connectAs = (address: string) =>
      new Promise((resolve, reject) => {
        const socket = new RawSocket(strict.url, { headers: { "x-real-ip": address } });
        socket.on("open", () => resolve(101));
        socket.on("unexpected-response", (_request, response) => resolve(response.statusCode));
        socket.on("error", reject);
      });
    expect(await connectAs("203.0.113.1")).toBe(101);
    expect(await connectAs("203.0.113.1")).toBe(429);
    expect(await connectAs("203.0.113.2")).toBe(101);
    // Only the proxy itself can add to the list, so what a client puts first does not count.
    expect(await connectAs("203.0.113.3, 203.0.113.1")).toBe(429);
    await strict.close();
  });

  it("ignores the header when it was not told to trust it", async () => {
    const strict = await startRelay({ port: 0, maxConnectionsPerAddress: 1 });
    const statuses = ["203.0.113.1", "203.0.113.2"].map(
      (address) =>
        new Promise((resolve) => {
          const socket = new RawSocket(strict.url, { headers: { "x-real-ip": address } });
          socket.on("open", () => resolve(101));
          socket.on("unexpected-response", (_request, response) => resolve(response.statusCode));
        }),
    );
    expect((await Promise.all(statuses)).sort()).toEqual([101, 429]);
    await strict.close();
  });

  it("turns everyone away when it is full", async () => {
    const small = await startRelay({ port: 0, maxConnections: 0 });
    const status = await new Promise((resolve) => {
      const socket = new RawSocket(small.url);
      socket.on("unexpected-response", (_request, response) => resolve(response.statusCode));
    });
    expect(status).toBe(503);
    await small.close();
  });

  it("closes clients that send too much, and serves them again later", async () => {
    const strict = await startRelay({ port: 0, framesPerSecond: 5 });
    const socket = new RawSocket(strict.url);
    await new Promise((resolve) => socket.on("open", resolve));
    for (let id = 0; id < 60; id++) socket.send(JSON.stringify({ type: "ping", id }));
    expect(await new Promise((resolve) => socket.on("close", resolve))).toBe(1013);
    await new Promise((resolve) => setTimeout(resolve, 250));
    const again = await WebSocketTransport.connect(strict.url);
    await expect(again.ping()).resolves.toBeUndefined();
    again.close();
    await strict.close();
  });

  it("refuses malformed frames and closes on oversized ones", async () => {
    const refusal = { type: "error", id: null, code: "invalid_frame" };
    const malformed = [
      "nonsense",
      "[]",
      '{"type":"subscribe","id":1,"topic":"x"}',
      JSON.stringify({ type: "publish", id: 1, topic, payload: "x" }),
      JSON.stringify({ type: "publish", id: 1, topic, payload: "x", ttl: 0 }),
    ];
    for (const data of malformed) await expect(sendRaw(data)).resolves.toEqual(refusal);
    await expect(sendRaw(Buffer.from([1, 2, 3]))).resolves.toEqual(refusal);
    await expect(sendRaw("x".repeat(5000))).resolves.toEqual({ closed: 1009 });
  });

  it("drops clients that stop answering", async () => {
    const strict = await startRelay({ port: 0, heartbeatMs: 20 });
    const socket = new RawSocket(strict.url, { autoPong: false });
    await new Promise((resolve) => socket.on("close", resolve));
    const healthy = new RawSocket(strict.url);
    await new Promise((resolve) => setTimeout(resolve, 150));
    expect(healthy.readyState).toBe(RawSocket.OPEN);
    await strict.close();
  });

  it("answers health checks and reports a port that is in use", async () => {
    const httpUrl = relay.url.replace("ws:", "http:");
    expect((await fetch(`${httpUrl}/health`)).status).toBe(200);
    expect((await fetch(httpUrl)).status).toBe(404);
    const port = Number(new URL(httpUrl).port);
    await expect(startRelay({ port })).rejects.toMatchObject({ code: "EADDRINUSE" });
  });
});
