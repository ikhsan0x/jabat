import { bytesToHex } from "@noble/hashes/utils.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { derivePairingKeys, generateKeyPair } from "../src/crypto.ts";
import {
  type AppSession,
  createPairing,
  createSignInMessage,
  JabatError,
  openPairing,
  parsePairingUri,
  type RequestHandler,
  RpcError,
  RpcErrorCode,
  resumeAppSession,
  resumeWalletSession,
  type WalletSession,
} from "../src/index.ts";
import { Link } from "../src/link.ts";
import { type Device, MemoryRelay } from "./memory-relay.ts";

const metadata = { name: "Example", url: "https://app.example" };
const chains = ["eip155:1", "eip155:10"];
const account = "eip155:1:0x1111111111111111111111111111111111111111";
const request = { chainId: "eip155:1", method: "personal_sign", params: ["0x00"] };
const DAY = 24 * 60 * 60_000;

let relay: MemoryRelay;

beforeEach(() => {
  relay = new MemoryRelay();
});

afterEach(() => {
  vi.useRealTimers();
});

const startPairing = (timeoutMs = 60_000, connectTransport = relay.connect) =>
  createPairing({ relayUrl: "wss://relay.example", metadata, chains, timeoutMs, connectTransport });

const scan = (uri: string, connectTransport = relay.connect) =>
  openPairing(uri, { connectTransport });

interface Connected {
  readonly app: AppSession;
  readonly wallet: WalletSession;
  readonly browser: Device;
  readonly phone: Device;
  /** What the wallet stored last. */
  readonly saved: () => string;
}

async function connect(
  onRequest: RequestHandler = () => null,
  lifetimeMs?: number,
): Promise<Connected> {
  const browser = relay.device();
  const phone = relay.device();
  const pairing = await startPairing(60_000, browser.connect);
  const proposal = await scan(pairing.uri, phone.connect);
  let saved = "";
  const wallet = await proposal.approve({
    accounts: [account],
    onRequest,
    onChange: (value) => {
      saved = value;
    },
    ...(lifetimeMs && { lifetimeMs }),
  });
  return { app: await pairing.approval, wallet, browser, phone, saved: () => saved };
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
    await vi.waitFor(() => expect(relay.connections).toBe(0));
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
    await vi.waitFor(() => expect(relay.connections).toBe(0));
  });

  it("gives up when no wallet answers in time", async () => {
    vi.useFakeTimers();
    const pairing = await startPairing(5_000);
    const outcome = expect(pairing.approval).rejects.toMatchObject({ code: "timeout" });
    await vi.advanceTimersByTimeAsync(5_000);
    await outcome;
    expect(relay.connections).toBe(0);
  });

  it("refuses a URI that was cancelled, used, or never offered", async () => {
    const cancelled = await startPairing();
    cancelled.cancel();
    await expect(scan(cancelled.uri)).rejects.toMatchObject({ code: "expired" });

    const used = await startPairing();
    await (await scan(used.uri)).approve({ accounts: [account], onRequest: () => null });
    await used.approval;
    await expect(scan(used.uri)).rejects.toMatchObject({ code: "expired" });

    const unknown = `jabat:${"0".repeat(64)}@1?relay=wss%3A%2F%2Frelay.example`;
    await expect(scan(unknown)).rejects.toMatchObject({ code: "expired" });
  });

  it("lets several wallets open the URI, and takes the first decision", async () => {
    const pairing = await startPairing();
    const first = await scan(pairing.uri);
    const second = await scan(pairing.uri);
    const onDisconnect = vi.fn();
    first.onDisconnect(onDisconnect);
    await second.approve({ accounts: [account], onRequest: () => null });
    expect((await pairing.approval).accounts).toEqual([account]);
    await vi.waitFor(() => expect(onDisconnect).toHaveBeenCalledOnce());
  });

  it("ignores noise that a relay injects", async () => {
    const pairing = await startPairing();
    const topics = () => new Set(relay.published.map(({ topic }) => topic));
    for (const topic of topics()) relay.inject(topic, "garbage");
    const proposal = await scan(pairing.uri);
    for (const { topic, payload } of [...relay.published]) {
      for (const target of topics()) if (target !== topic) relay.inject(target, payload);
    }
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

  it("refuses to start without valid chains or a relay", async () => {
    const options = { metadata, connectTransport: relay.connect };
    await expect(
      createPairing({ ...options, relayUrl: "wss://relay.example", chains: ["ethereum"] }),
    ).rejects.toMatchObject({ code: "invalid_argument" });
    await expect(
      createPairing({ ...options, relayUrl: "ws://relay.example", chains }),
    ).rejects.toMatchObject({ code: "invalid_uri" });
    relay.isDown = true;
    await expect(startPairing()).rejects.toMatchObject({ code: "relay_error" });
    expect(relay.connections).toBe(0);
  });
});

describe("signing in while connecting", () => {
  const signIn = {
    domain: "app.example",
    uri: "https://app.example/",
    nonce: "abcdef123456",
    issuedAt: new Date().toISOString(),
  };
  const pair = (options: object = { signIn }) =>
    createPairing({
      relayUrl: "wss://relay.example",
      metadata,
      chains,
      connectTransport: relay.connect,
      ...options,
    });
  const options = { accounts: [account], onRequest: () => null };

  it("takes one approval for both", async () => {
    const pairing = await pair();
    const proposal = await scan(pairing.uri);
    expect(proposal.signIn).toEqual(signIn);
    const message = createSignInMessage({ ...signIn, account });
    await proposal.approve({ ...options, signIn: { message, signature: "0x12" } });
    expect((await pairing.approval).signIn).toEqual({ account, message, signature: "0x12" });
  });

  it("is up to the wallet, and only offered if the app wants it", async () => {
    const pairing = await pair();
    await (await scan(pairing.uri)).approve(options);
    expect((await pairing.approval).signIn).toBeNull();

    const without = await pair({});
    const proposal = await scan(without.uri);
    expect(proposal.signIn).toBeNull();
    await proposal.approve({ ...options, signIn: { message: "Hi", signature: "0x12" } });
    expect((await without.approval).signIn).toBeNull();
  });

  it("ignores a message that the app did not ask for", async () => {
    for (const message of [
      createSignInMessage({ ...signIn, nonce: "fedcba654321", account }),
      createSignInMessage({ ...signIn, account: account.replace("0x11", "0x22") }),
      "Hello",
    ]) {
      const pairing = await pair();
      await (await scan(pairing.uri)).approve({
        ...options,
        signIn: { message, signature: "0x12" },
      });
      expect((await pairing.approval).signIn).toBeNull();
    }
  });

  it("refuses a request that could not become a message", async () => {
    await expect(pair({ signIn: { ...signIn, nonce: "x" } })).rejects.toMatchObject({
      code: "invalid_argument",
    });
  });
});

describe("session", () => {
  it("delivers requests to the wallet and answers to the app", async () => {
    const onRequest = vi.fn(async () => "0xsignature");
    const { app } = await connect(onRequest);
    await expect(app.request(request)).resolves.toBe("0xsignature");
    expect(onRequest).toHaveBeenCalledExactlyOnceWith(request);
    await vi.waitFor(() => expect(relay.waiting).toBeLessThanOrEqual(1));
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

  it("tells a wallet that listens late that the app is gone already", async () => {
    const pairing = await startPairing();
    const proposal = await scan(pairing.uri);
    void pairing.approval.then((app) => app.disconnect());
    const wallet = await proposal.approve({
      accounts: [account],
      onRequest: () => null,
      onChange: () => new Promise((resolve) => setTimeout(resolve, 20)),
    });
    const onDisconnect = vi.fn();
    wallet.onDisconnect(onDisconnect);
    await vi.waitFor(() => expect(onDisconnect).toHaveBeenCalledOnce());
  });

  it("ends for both sides, and fails open requests, when either side disconnects", async () => {
    const { app, wallet } = await connect(() => new Promise(() => {}));
    const onDisconnect = vi.fn();
    app.onDisconnect(onDisconnect);
    const open = expect(app.request(request)).rejects.toMatchObject({ code: "disconnected" });
    await wallet.disconnect();
    await open;
    expect(onDisconnect).toHaveBeenCalledOnce();
    await vi.waitFor(() => expect(relay.connections).toBe(0));
    await expect(app.request(request)).rejects.toBeInstanceOf(JabatError);
  });
});

describe("lost connections", () => {
  it("do not lose an answer of a wallet that waits before it goes away", async () => {
    let answer = (_: string) => {};
    const { app, wallet, phone } = await connect(
      () =>
        new Promise((resolve) => {
          answer = resolve;
        }),
    );
    await wallet.idle();
    const signature = app.request(request);
    await new Promise((resolve) => setTimeout(resolve, 5));
    phone.drop();
    const isIdle = vi.fn();
    const idle = wallet.idle().then(isIdle);
    answer("signed");
    await Promise.resolve();
    expect(isIdle).not.toHaveBeenCalled();
    wallet.reconnect();
    await idle;
    wallet.close();
    await expect(signature).resolves.toBe("signed");
  });

  it("do not end the session, and lose nothing on the way", async () => {
    const { app, wallet, browser, phone } = await connect(({ method }) => method);
    const onDisconnect = vi.fn();
    app.onDisconnect(onDisconnect);
    wallet.onDisconnect(onDisconnect);
    browser.drop();
    phone.drop();
    const answer = app.request(request);
    app.reconnect();
    wallet.reconnect();
    await expect(answer).resolves.toBe("personal_sign");
    expect(onDisconnect).not.toHaveBeenCalled();
  });

  it("are retried until the relay is back", async () => {
    vi.useFakeTimers();
    const { app } = await connect(() => "signed");
    relay.isDown = true;
    relay.crash();
    const answer = app.request(request);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(relay.connections).toBe(0);
    relay.isDown = false;
    await vi.advanceTimersByTimeAsync(31_000);
    await expect(answer).resolves.toBe("signed");
  });

  it("do not make clients hammer a relay that keeps hanging up", async () => {
    vi.useFakeTimers();
    const { app } = await connect();
    let connections = 0;
    const session = resumeAppSession(app.save(), {
      connectTransport: async (url) => {
        connections++;
        const transport = await relay.connect(url);
        setTimeout(() => transport.close(), 1);
        return transport;
      },
    });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(connections).toBeGreaterThan(3);
    expect(connections).toBeLessThan(15);
    session.close();
  });

  it("work out when app and wallet share a phone, and are never awake together", async () => {
    const browser = relay.device();
    const phone = relay.device();
    const settled = () => new Promise((resolve) => setTimeout(resolve, 5));

    const pairing = await startPairing(60_000, browser.connect);
    browser.suspend();
    const proposal = await scan(pairing.uri, phone.connect);
    const onRequest = vi.fn(() => "signed");
    await proposal.approve({ accounts: [account], onRequest });
    phone.suspend();

    browser.wake();
    const app = await pairing.approval;
    const answer = app.request(request);
    await settled();
    browser.suspend();

    phone.wake();
    await vi.waitFor(() => expect(onRequest).toHaveBeenCalledOnce());
    await settled();
    phone.suspend();

    browser.wake();
    app.reconnect();
    await expect(answer).resolves.toBe("signed");
  });
});

describe("saved sessions", () => {
  it("continue after both sides restart", async () => {
    const { app, wallet, saved } = await connect();
    const savedApp = app.save();
    app.close();
    wallet.close();
    await vi.waitFor(() => expect(relay.connections).toBe(0));

    const resumedApp = resumeAppSession(savedApp, { connectTransport: relay.connect });
    const resumedWallet = resumeWalletSession(saved(), {
      connectTransport: relay.connect,
      onRequest: () => "after restart",
    });
    expect(resumedApp.accounts).toEqual([account]);
    expect(resumedWallet.metadata).toEqual(metadata);
    await expect(resumedApp.request(request)).resolves.toBe("after restart");
  });

  it("can be used by several pages at once", async () => {
    const { app } = await connect(({ params }) => params);
    const other = resumeAppSession(app.save(), { connectTransport: relay.connect });
    const answers = [
      app.request({ ...request, params: [1] }),
      other.request({ ...request, params: [2] }),
    ];
    await expect(Promise.all(answers)).resolves.toEqual([[1], [2]]);
  });

  it("leave an answer for the page that asked, while another one is open", async () => {
    let decide: (answer: string) => void = () => {};
    const { app, browser } = await connect(
      () =>
        new Promise((resolve) => {
          decide = resolve;
        }),
    );
    resumeAppSession(app.save(), { connectTransport: relay.connect });
    const answer = app.request(request);
    await new Promise((resolve) => setTimeout(resolve, 5));
    browser.suspend();
    decide("signed");
    await new Promise((resolve) => setTimeout(resolve, 5));
    browser.wake();
    app.reconnect();
    await expect(answer).resolves.toBe("signed");
  });

  it("end when the other side disconnected in the meantime", async () => {
    const { app, wallet } = await connect();
    const savedApp = app.save();
    app.close();
    await wallet.disconnect();
    const resumed = resumeAppSession(savedApp, { connectTransport: relay.connect });
    const onDisconnect = vi.fn();
    resumed.onDisconnect(onDisconnect);
    await vi.waitFor(() => expect(onDisconnect).toHaveBeenCalledOnce());
  });

  it("closing does not count as disconnecting", async () => {
    const { app, wallet } = await connect();
    const onDisconnect = vi.fn();
    app.onDisconnect(onDisconnect);
    wallet.onDisconnect(onDisconnect);
    const open = expect(app.request(request)).rejects.toMatchObject({ code: "disconnected" });
    app.close();
    await open;
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(onDisconnect).not.toHaveBeenCalled();
  });

  it("show a request once, even if it is replayed after a restart", async () => {
    const onRequest = vi.fn(() => "signed");
    const { app, wallet, saved } = await connect(onRequest);
    await app.request(request);
    const replay = () => {
      for (const { topic, payload } of [...relay.published]) relay.inject(topic, payload);
    };
    replay();
    wallet.close();
    resumeWalletSession(saved(), { connectTransport: relay.connect, onRequest });
    await vi.waitFor(() => expect(relay.connections).toBe(2));
    replay();
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(onRequest).toHaveBeenCalledOnce();
  });

  it("are stored before the user sees a request", async () => {
    const steps: string[] = [];
    const pairing = await startPairing();
    const proposal = await scan(pairing.uri);
    await proposal.approve({
      accounts: [account],
      onRequest: () => {
        steps.push("asked");
        return null;
      },
      onChange: async (saved) => {
        await new Promise((resolve) => setTimeout(resolve, 5));
        if (JSON.parse(saved).seenRequests.length > 0) steps.push("stored");
      },
    });
    await (await pairing.approval).request(request);
    expect(steps).toEqual(["stored", "asked"]);
  });

  it("expire on both sides, no later than after seven days", async () => {
    vi.useFakeTimers();
    const { app, wallet, saved } = await connect(() => null, 30 * DAY);
    await vi.advanceTimersByTimeAsync(1);
    const savedApp = app.save();
    const savedWallet = saved();
    const onDisconnect = vi.fn();
    app.onDisconnect(onDisconnect);
    wallet.onDisconnect(onDisconnect);
    await vi.advanceTimersByTimeAsync(7 * DAY - 1_000);
    expect(onDisconnect).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(onDisconnect).toHaveBeenCalledTimes(2);
    expect(() => resumeAppSession(savedApp)).toThrow(expect.objectContaining({ code: "expired" }));
    expect(() => resumeWalletSession(savedWallet, { onRequest: () => null })).toThrow(
      expect.objectContaining({ code: "expired" }),
    );
  });

  it("do not last longer because a wallet says so", async () => {
    const pairing = await startPairing();
    const { relayUrl, secret } = parsePairingUri(pairing.uri);
    const own = generateKeyPair();
    const link = await Link.open({
      relayUrl,
      keys: derivePairingKeys("wallet", secret),
      connectTransport: relay.connect,
      onMessage: () => {},
    });
    const publicKey = bytesToHex(own.publicKey);
    await link.send({ type: "approve", publicKey, accounts: [account], lifetime: 1e9 }, 60);
    const app = await pairing.approval;
    expect(app.expiresAt).toBeLessThanOrEqual(Date.now() + 7 * DAY);
    app.close();
    link.close();
  });

  it("are dropped by the wallet if the app never picks up the approval", async () => {
    vi.useFakeTimers();
    const browser = relay.device();
    const pairing = await startPairing(60_000, browser.connect);
    browser.suspend();
    const proposal = await scan(pairing.uri);
    const wallet = await proposal.approve({ accounts: [account], onRequest: () => null });
    const onDisconnect = vi.fn();
    wallet.onDisconnect(onDisconnect);
    await vi.advanceTimersByTimeAsync(DAY - 1_000);
    expect(onDisconnect).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(onDisconnect).toHaveBeenCalledOnce();
  });

  it("are rejected when they are not what was saved", async () => {
    const { app, saved } = await connect();
    const record = JSON.parse(app.save());
    const malformed = [
      "",
      "{}",
      saved(),
      JSON.stringify({ ...record, version: 2 }),
      JSON.stringify({ ...record, secret: "00" }),
      JSON.stringify({ ...record, accounts: [] }),
    ];
    for (const value of malformed) {
      expect(() => resumeAppSession(value)).toThrow(
        expect.objectContaining({ code: "invalid_argument" }),
      );
    }
    expect(() =>
      resumeAppSession(JSON.stringify({ ...record, relayUrl: "ws://relay.example" })),
    ).toThrow("wss:");
  });
});
