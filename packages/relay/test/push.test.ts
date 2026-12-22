import {
  createPairing,
  openPairing,
  resumeWalletSession,
  type WalletSession,
  WebSocketTransport,
} from "@jabat/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type Relay, startRelay } from "../src/index.ts";
import { PushNotifier } from "../src/push.ts";
import { MemoryStore } from "../src/store.ts";

const topic = "a".repeat(64);
const pushUrl = "https://push.wallet.example/devices/123";
const account = "eip155:1:0x1111111111111111111111111111111111111111";
const request = { chainId: "eip155:1", method: "personal_sign", params: ["0x00"] };

let relay: Relay;
const notify = vi.fn(async (_url: string, _init: RequestInit) => new Response());

beforeEach(async () => {
  notify.mockClear();
  vi.stubGlobal("fetch", notify);
  relay = await startRelay({ port: 0, pushHosts: ["Push.Wallet.example"] });
});

afterEach(async () => {
  await relay.close();
  vi.unstubAllGlobals();
});

describe("push notifications", () => {
  it("wake up a wallet that is away, and reveal nothing", async () => {
    let saved = "";
    const pairing = await createPairing({
      relayUrl: relay.url,
      metadata: { name: "Example", url: "https://app.example" },
      chains: ["eip155:1"],
    });
    const options = {
      onRequest: () => "signed",
      onChange: (value: string) => {
        saved = value;
      },
      pushUrl,
    };
    const wallet: WalletSession = await (await openPairing(pairing.uri)).approve({
      accounts: [account],
      ...options,
    });
    const app = await pairing.approval;
    await app.request(request);
    expect(notify).not.toHaveBeenCalled();

    wallet.close();
    await new Promise((resolve) => setTimeout(resolve, 50));
    const answers = [app.request(request), app.request(request)];
    await vi.waitFor(() => expect(notify).toHaveBeenCalled());
    const [url, init] = notify.mock.calls[0] ?? [];
    expect(url).toBe(pushUrl);
    expect(init).toMatchObject({ method: "POST", redirect: "error" });
    expect(init?.body).toBeUndefined();

    // What the wallet does when the notification arrives.
    const resumed = resumeWalletSession(saved, options);
    await expect(Promise.all(answers)).resolves.toEqual(["signed", "signed"]);
    expect(notify).toHaveBeenCalledOnce();
    resumed.close();
    app.close();
  });

  it("go only to hosts that the operator allows, and only for one's own inbox", async () => {
    const client = await WebSocketTransport.connect(relay.url);
    await expect(client.notify(topic, pushUrl, 60)).rejects.toThrow("push_not_allowed");
    await client.subscribe(topic, () => {});
    await expect(client.notify(topic, pushUrl, 60)).resolves.toBeUndefined();
    for (const url of [
      "https://evil.example/devices/123",
      "https://push.wallet.example.evil.example/",
      "http://push.wallet.example/devices/123",
      "https://push.wallet.example:8443/",
      "https://user:password@push.wallet.example/",
      "https://127.0.0.1/",
      "file:///etc/passwd",
      "nonsense",
    ]) {
      await expect(client.notify(topic, url, 60)).rejects.toThrow("push_not_allowed");
    }
    client.close();
  });

  it("reach a wallet that only looks connected", async () => {
    vi.useFakeTimers();
    const store = new MemoryStore({
      maxMessagesPerTopic: 9,
      maxBytes: 9_999,
      maxBytesPerSender: 9_999,
    });
    const push = new PushNotifier(store, ["push.wallet.example"]);
    await store.setPushUrl(topic, pushUrl, 60);
    const handled = await store.add(topic, "1", 60, "me");
    push.announce(topic, handled?.id ?? -1, true);
    await store.remove(topic, handled?.id ?? -1);
    await vi.advanceTimersByTimeAsync(6_000);
    expect(notify).not.toHaveBeenCalled();

    const ignored = await store.add(topic, "2", 60, "me");
    push.announce(topic, ignored?.id ?? -1, true);
    await vi.advanceTimersByTimeAsync(4_000);
    expect(notify).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(2_000);
    expect(notify).toHaveBeenCalledOnce();
    vi.useRealTimers();
  });

  it("do not matter when the push service fails", async () => {
    notify.mockRejectedValueOnce(new Error("offline"));
    const client = await WebSocketTransport.connect(relay.url);
    await client.subscribe(topic, () => {});
    await client.notify(topic, pushUrl, 60);
    client.close();
    await new Promise((resolve) => setTimeout(resolve, 50));
    const sender = await WebSocketTransport.connect(relay.url);
    await sender.publish(topic, "x", 60);
    await vi.waitFor(() => expect(notify).toHaveBeenCalledOnce());
    await expect(sender.ping()).resolves.toBeUndefined();
    sender.close();
  });
});
