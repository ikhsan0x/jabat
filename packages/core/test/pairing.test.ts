import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  type AppSession,
  createPairing,
  JabatError,
  openPairing,
  type RequestHandler,
  RpcError,
  RpcErrorCode,
  type WalletSession,
} from "../src/index.ts";
import { MemoryRelay } from "./memory-relay.ts";

const metadata = { name: "Example", url: "https://app.example" };
const chains = ["eip155:1", "eip155:10"];
const account = "eip155:1:0x1111111111111111111111111111111111111111";

let relay: MemoryRelay;

beforeEach(() => {
  relay = new MemoryRelay();
});

afterEach(() => {
  vi.useRealTimers();
});

const startPairing = (timeoutMs = 60_000) =>
  createPairing({
    relayUrl: "wss://relay.example",
    metadata,
    chains,
    timeoutMs,
    connectTransport: relay.connect,
  });

const scan = (uri: string, timeoutMs = 1_000) =>
  openPairing(uri, { timeoutMs, connectTransport: relay.connect });

async function connect(
  onRequest: RequestHandler = () => null,
): Promise<{ app: AppSession; wallet: WalletSession }> {
  const pairing = await startPairing();
  const proposal = await scan(pairing.uri);
  const wallet = await proposal.approve({ accounts: [account], onRequest });
  return { app: await pairing.approval, wallet };
}

describe("pairing", () => {
  it("shows the proposal to the wallet and the accounts to the app", async () => {
    const pairing = await startPairing();
    const proposal = await scan(pairing.uri);
    expect(proposal.metadata).toEqual(metadata);
    expect(proposal.chains).toEqual(chains);
    await proposal.approve({ accounts: [account], onRequest: () => null });
    expect((await pairing.approval).accounts).toEqual([account]);
  });

  it("never sends metadata or accounts through the relay in the clear", async () => {
    await connect();
    const traffic = JSON.stringify(relay.published);
    expect(traffic).not.toContain(metadata.name);
    expect(traffic).not.toContain("0x1111");
  });

  it("tells the app when the wallet rejects, and closes both connections", async () => {
    const pairing = await startPairing();
    await (await scan(pairing.uri)).reject();
    await expect(pairing.approval).rejects.toMatchObject({ code: "rejected" });
    expect(relay.connections).toBe(0);
  });

  it("tells the wallet when the app cancels", async () => {
    const pairing = await startPairing();
    const proposal = await scan(pairing.uri);
    const onDisconnect = vi.fn();
    proposal.onDisconnect(onDisconnect);
    pairing.cancel();
    await expect(pairing.approval).rejects.toMatchObject({ code: "cancelled" });
    await vi.waitFor(() => expect(onDisconnect).toHaveBeenCalledOnce());
    await expect(
      proposal.approve({ accounts: [account], onRequest: () => null }),
    ).rejects.toMatchObject({ code: "disconnected" });
  });

  it("gives up when no wallet answers in time", async () => {
    vi.useFakeTimers();
    const pairing = await startPairing(5_000);
    const outcome = expect(pairing.approval).rejects.toMatchObject({ code: "timeout" });
    await vi.advanceTimersByTimeAsync(5_000);
    await outcome;
    expect(relay.connections).toBe(0);
  });

  it("tells the wallet when the app is already gone", async () => {
    const pairing = await startPairing();
    pairing.cancel();
    await expect(scan(pairing.uri)).rejects.toMatchObject({ code: "peer_offline" });
    expect(relay.connections).toBe(0);
  });

  it("serves only the first wallet that scans the URI", async () => {
    const pairing = await startPairing();
    await scan(pairing.uri);
    await expect(scan(pairing.uri, 50)).rejects.toMatchObject({ code: "timeout" });
  });

  it("ignores noise that a relay injects", async () => {
    const pairing = await startPairing();
    const topic = pairing.uri.slice("jabat:".length, "jabat:".length + 64);
    relay.inject(topic, "garbage");
    relay.inject(topic, JSON.stringify({ seq: 0, box: "00", key: "00".repeat(32) }));
    const proposal = await scan(pairing.uri);
    relay.inject(topic, "garbage");
    await proposal.approve({ accounts: [account], onRequest: () => null });
    expect((await pairing.approval).accounts).toEqual([account]);
  });

  it("lets the wallet approve only well-formed accounts on the proposed chains, once", async () => {
    const proposal = await scan((await startPairing()).uri);
    const onRequest = () => null;
    for (const accounts of [[], ["0x1111"], [account, "eip155:137:0x1111"]]) {
      await expect(proposal.approve({ accounts, onRequest })).rejects.toMatchObject({
        code: "invalid_argument",
      });
    }
    await proposal.approve({ accounts: [account], onRequest });
    await expect(proposal.reject()).rejects.toMatchObject({ code: "invalid_argument" });
  });

  it("refuses to start without valid chains or a secure relay", async () => {
    const options = { metadata, connectTransport: relay.connect };
    await expect(
      createPairing({ ...options, relayUrl: "wss://relay.example", chains: ["ethereum"] }),
    ).rejects.toMatchObject({ code: "invalid_argument" });
    await expect(
      createPairing({ ...options, relayUrl: "ws://relay.example", chains }),
    ).rejects.toMatchObject({ code: "invalid_uri" });
    expect(relay.connections).toBe(0);
  });
});

describe("session", () => {
  const request = { chainId: "eip155:1", method: "personal_sign", params: ["0x00"] };

  it("delivers requests to the wallet and answers to the app", async () => {
    const onRequest = vi.fn(async () => "0xsignature");
    const { app } = await connect(onRequest);
    await expect(app.request(request)).resolves.toBe("0xsignature");
    expect(onRequest).toHaveBeenCalledExactlyOnceWith(request);
  });

  it("matches answers to requests when they arrive out of order", async () => {
    const { app } = await connect(async ({ method }) => {
      if (method === "slow") await new Promise((resolve) => setTimeout(resolve, 20));
      return method;
    });
    const answers = ["slow", "fast"].map((method) => app.request({ ...request, method }));
    await expect(Promise.all(answers)).resolves.toEqual(["slow", "fast"]);
  });

  it("passes on a refusal, but hides internal wallet errors", async () => {
    const { app } = await connect(({ method }) => {
      if (method === "refuse") throw new RpcError(RpcErrorCode.UserRejected, "User said no");
      if (method === "bigint") return 1n;
      throw new Error("secret detail");
    });
    const ask = (method: string) => app.request({ ...request, method });
    await expect(ask("refuse")).rejects.toMatchObject({ code: 4001, message: "User said no" });
    for (const method of ["crash", "bigint"]) {
      await expect(ask(method)).rejects.toMatchObject({
        code: RpcErrorCode.Internal,
        message: "Internal wallet error",
      });
    }
  });

  it("refuses requests for chains the wallet did not approve", async () => {
    const onRequest = vi.fn();
    const { app } = await connect(onRequest);
    await expect(app.request({ ...request, chainId: "eip155:10" })).rejects.toMatchObject({
      code: RpcErrorCode.Unauthorized,
    });
    expect(onRequest).not.toHaveBeenCalled();
  });

  it("times out requests the wallet leaves unanswered", async () => {
    const { app } = await connect(() => new Promise(() => {}));
    await expect(app.request(request, { timeoutMs: 10 })).rejects.toMatchObject({
      code: "timeout",
    });
  });

  it("ends for both sides, and fails open requests, when either side disconnects", async () => {
    const { app, wallet } = await connect(() => new Promise(() => {}));
    const onDisconnect = vi.fn();
    app.onDisconnect(onDisconnect);
    const open = expect(app.request(request)).rejects.toMatchObject({ code: "disconnected" });
    await wallet.disconnect();
    await open;
    expect(onDisconnect).toHaveBeenCalledOnce();
    expect(relay.connections).toBe(0);
    await expect(app.request(request)).rejects.toBeInstanceOf(JabatError);
  });

  it("ends when the relay goes away", async () => {
    const { app, wallet } = await connect();
    const onDisconnect = vi.fn();
    app.onDisconnect(onDisconnect);
    wallet.onDisconnect(onDisconnect);
    relay.shutDown();
    expect(onDisconnect).toHaveBeenCalledTimes(2);
  });
});
