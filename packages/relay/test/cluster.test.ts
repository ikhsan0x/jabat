import { createPairing, openPairing, WebSocketTransport } from "@jabat/core";
import { createClient } from "@redis/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { WebSocket as RawSocket } from "ws";
import { type Relay, startRelay } from "../src/index.ts";
import { redisUrl } from "./redis.ts";

const account = "eip155:1:0x1111111111111111111111111111111111111111";
const request = { chainId: "eip155:1", method: "personal_sign", params: ["0x00"] };
const options = {
  metadata: { name: "Example", url: "https://app.example" },
  chains: ["eip155:1"],
};

describe.runIf(redisUrl)("relays that share a Redis", () => {
  const relays: Relay[] = [];
  const start = async (port = 0) => {
    const relay = await startRelay({ port, redisUrl: redisUrl ?? "" });
    relays.push(relay);
    return relay;
  };

  afterEach(async () => {
    await Promise.all(relays.splice(0).map((relay) => relay.close()));
  });

  it("connect an app and a wallet that reached different ones", async () => {
    const [first, second] = [await start(), await start()];
    const pairing = await createPairing({ ...options, relayUrl: first.url });
    const proposal = await openPairing(pairing.uri, {
      connectTransport: () => WebSocketTransport.connect(second.url),
    });
    await proposal.approve({ accounts: [account], onRequest: () => "signed" });
    const app = await pairing.approval;
    await expect(app.request(request)).resolves.toBe("signed");
    await app.disconnect();
  });

  it("keep waiting messages through a restart", async () => {
    const topic = crypto.randomUUID().replaceAll("-", "").repeat(2);
    const before = await start();
    const sender = await WebSocketTransport.connect(before.url);
    await sender.publish(topic, "still here", 60);
    await before.close();

    const after = await start();
    const receiver = await WebSocketTransport.connect(after.url);
    const received: string[] = [];
    await receiver.subscribe(topic, (payload, confirm) => {
      received.push(payload);
      confirm();
    });
    expect(received).toEqual(["still here"]);
    receiver.close();
  });

  it("turn clients away while Redis is gone, and serve them again afterwards", {
    timeout: 15_000,
  }, async () => {
    const relay = await start();
    const health = async () => (await fetch(`${relay.url.replace("ws:", "http:")}/health`)).status;
    const pairing = await createPairing({ ...options, relayUrl: relay.url });
    const proposal = await openPairing(pairing.uri);
    await proposal.approve({ accounts: [account], onRequest: () => "signed" });
    const app = await pairing.approval;
    await app.request(request);

    vi.spyOn(console, "error").mockImplementation(() => {});
    const admin = await createClient({ url: redisUrl ?? "" }).connect();
    const { maxclients = "10000" } = await admin.configGet("maxclients");
    try {
      // Cuts the relay off, and lets nobody but this test back in.
      await admin.configSet("maxclients", "1");
      await admin.sendCommand(["CLIENT", "KILL", "TYPE", "NORMAL", "SKIPME", "YES"]);
      await admin.sendCommand(["CLIENT", "KILL", "TYPE", "PUBSUB"]);
      await vi.waitFor(async () => expect(await health()).toBe(503));

      const socket = new RawSocket(relay.url);
      await new Promise((resolve) => socket.on("open", resolve));
      socket.send(JSON.stringify({ type: "subscribe", id: 1, topic: "a".repeat(64) }));
      expect(await new Promise((resolve) => socket.on("close", resolve))).toBe(1013);

      const answer = app.request(request);
      await new Promise((resolve) => setTimeout(resolve, 100));
      await admin.configSet("maxclients", maxclients);
      await expect(answer).resolves.toBe("signed");
      expect(await health()).toBe(200);
    } finally {
      await admin.configSet("maxclients", maxclients);
      admin.destroy();
      vi.restoreAllMocks();
    }
    await app.disconnect();
  });

  it("report a Redis that cannot be reached at the start", async () => {
    await expect(startRelay({ port: 0, redisUrl: "redis://127.0.0.1:1" })).rejects.toThrow();
  });
});
