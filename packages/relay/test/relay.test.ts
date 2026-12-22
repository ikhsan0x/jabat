import { createPairing, JabatError, openPairing, WebSocketTransport } from "@jabat/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { WebSocket as RawSocket } from "ws";
import { type Relay, startRelay } from "../src/index.ts";

const topic = "a".repeat(64);
const account = "eip155:1:0x1111111111111111111111111111111111111111";

let relay: Relay;

beforeEach(async () => {
  relay = await startRelay({ port: 0, maxPayloadBytes: 4096, maxTopicsPerClient: 2 });
});

afterEach(() => relay.close());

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

describe("a pairing over a real relay", () => {
  it("connects, signs and disconnects", async () => {
    const pairing = await createPairing({
      relayUrl: relay.url,
      metadata: { name: "Example", url: "https://app.example" },
      chains: ["eip155:1"],
    });
    const proposal = await openPairing(pairing.uri);
    const wallet = await proposal.approve({
      accounts: [account],
      onRequest: ({ method }) => `${method} done`,
    });
    const app = await pairing.approval;
    const onDisconnect = vi.fn();
    app.onDisconnect(onDisconnect);
    await expect(
      app.request({ chainId: "eip155:1", method: "personal_sign", params: ["0x00"] }),
    ).resolves.toBe("personal_sign done");
    await wallet.disconnect();
    await vi.waitFor(() => expect(onDisconnect).toHaveBeenCalledOnce());
  });

  it("reports a wallet that vanished without saying goodbye", async () => {
    const pairing = await createPairing({
      relayUrl: relay.url,
      metadata: { name: "Example", url: "https://app.example" },
      chains: ["eip155:1"],
    });
    let walletTransport: WebSocketTransport | undefined;
    const proposal = await openPairing(pairing.uri, {
      connectTransport: async (url) => {
        walletTransport = await WebSocketTransport.connect(url);
        return walletTransport;
      },
    });
    await proposal.approve({ accounts: [account], onRequest: () => null });
    const app = await pairing.approval;
    const onDisconnect = vi.fn();
    app.onDisconnect(onDisconnect);
    walletTransport?.close();
    await expect(app.request({ chainId: "eip155:1", method: "any" })).rejects.toBeInstanceOf(
      JabatError,
    );
    await vi.waitFor(() => expect(onDisconnect).toHaveBeenCalledOnce());
  });

  it("keeps the session when a wallet that scanned the URI too late leaves", async () => {
    const pairing = await createPairing({
      relayUrl: relay.url,
      metadata: { name: "Example", url: "https://app.example" },
      chains: ["eip155:1"],
    });
    const proposal = await openPairing(pairing.uri);
    await proposal.approve({ accounts: [account], onRequest: () => "still here" });
    const app = await pairing.approval;
    await expect(openPairing(pairing.uri, { timeoutMs: 20 })).rejects.toMatchObject({
      code: "timeout",
    });
    await expect(app.request({ chainId: "eip155:1", method: "any" })).resolves.toBe("still here");
    await app.disconnect();
  });
});

describe("relay", () => {
  it("forwards only to other subscribers of the same topic", async () => {
    const [a, b, outsider] = await Promise.all(
      Array.from({ length: 3 }, () => WebSocketTransport.connect(relay.url)),
    );
    if (!a || !b || !outsider) throw new Error("Could not connect");
    const received: string[] = [];
    const record = (name: string) => ({
      onMessage: (payload: string) => received.push(`${name}:${payload}`),
      onPeerLeft: () => received.push(`${name} is alone`),
    });
    await a.subscribe(topic, record("a"));
    await expect(a.publish(topic, "x")).rejects.toMatchObject({ code: "peer_offline" });
    await b.subscribe(topic, record("b"));
    await outsider.subscribe("b".repeat(64), record("outsider"));
    await a.publish(topic, "x");
    await vi.waitFor(() => expect(received).toEqual(["b:x"]));
    await expect(outsider.publish(topic, "x")).rejects.toThrow("not_subscribed");
    a.close();
    await vi.waitFor(() => expect(received).toEqual(["b:x", "b is alone"]));
    for (const transport of [b, outsider]) transport.close();
  });

  it("limits the topics of one client", async () => {
    const client = await WebSocketTransport.connect(relay.url);
    const ignore = { onMessage: () => {}, onPeerLeft: () => {} };
    await client.subscribe("1".repeat(64), ignore);
    await client.subscribe("2".repeat(64), ignore);
    await expect(client.subscribe("3".repeat(64), ignore)).rejects.toThrow("too_many_topics");
    await expect(client.subscribe("1".repeat(64), ignore)).resolves.toBeUndefined();
    client.close();
  });

  it("refuses malformed frames and closes on oversized ones", async () => {
    const refusal = { type: "error", id: null, code: "invalid_frame" };
    for (const data of ["nonsense", "[]", '{"type":"subscribe","id":1,"topic":"x"}']) {
      await expect(sendRaw(data)).resolves.toEqual(refusal);
    }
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
