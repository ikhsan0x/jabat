// @vitest-environment jsdom
import { hashMessage } from "viem";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  connectExtension,
  createEthereumProvider,
  createKisinodeWallet,
  type Eip1193Provider,
  type ExtensionWallet,
  formatKisinodeAddress,
  getCallsStatus,
  parseCallsId,
  parseKisinodeAddress,
  type Session,
  sendCalls,
  watchExtensions,
} from "../src/index.ts";
import { createSignInMessage, verifySignIn } from "../src/sign-in.ts";
import { FakeKisinode } from "./fake-kisinode.ts";
import key from "./kisinode-key.json" with { type: "json" };

const kisinode = "eip155:5474";
const friend = "0x4b49534900000000000000000000000000000001";
const hash = `0x${"ab".repeat(32)}`;

let wallet: FakeKisinode;
let stop: () => void;

beforeEach(() => {
  localStorage.clear();
  wallet = new FakeKisinode();
  vi.stubGlobal("open", wallet.open);
  stop = () => {};
});
afterEach(() => {
  stop();
  vi.unstubAllGlobals();
});

/** Returns what a page finds, once every wallet has announced itself. */
function find(chains: readonly string[]): readonly ExtensionWallet[] {
  let found: readonly ExtensionWallet[] = [];
  stop = watchExtensions(chains, (wallets) => {
    found = wallets;
  });
  return found;
}

function announce(name: string, provider: Eip1193Provider): () => void {
  const detail = { info: { uuid: name, name, rdns: `example.${name}` }, provider };
  const say = () => window.dispatchEvent(new CustomEvent("eip6963:announceProvider", { detail }));
  window.addEventListener("eip6963:requestProvider", say);
  return () => window.removeEventListener("eip6963:requestProvider", say);
}

const connect = (): Promise<Session> =>
  connectExtension(createKisinodeWallet(), { chains: ["eip155:1", kisinode] });

describe("addresses of Kisinode", () => {
  // From core/tests/wallet.rs and web/src/lib/system.ts of Kisinode.
  it.each([
    [`0x${"00".repeat(20)}`, "kisi1111111111111111111111111114nidxc"],
    [`0x${"ff".repeat(20)}`, "kisiQLbz7JHiBTspS962RLKV8GndWFwdfs3zq"],
    ["0x4b49534900000000000000000000000000000005", "kisi7s5X814zEANY2QViXHLhMQWaF4ZcQnrz9"],
    [key.address, key.text],
  ])("%s is written as %s", (address, text) => {
    expect(formatKisinodeAddress(address)).toBe(text);
    expect(formatKisinodeAddress(`0x${address.slice(2).toUpperCase()}`)).toBe(text);
    expect(parseKisinodeAddress(text)).toBe(address);
  });

  it("have a checksum, and one spelling", () => {
    const text = formatKisinodeAddress(friend);
    for (let index = 4; index < text.length; index++) {
      const letter = text[index] === "2" ? "3" : "2";
      expect(
        parseKisinodeAddress(text.slice(0, index) + letter + text.slice(index + 1)),
      ).toBeNull();
    }
    // The last one is a real address plus 2^192.
    const wrong = [text.toLowerCase(), text.slice(4), `${text}1`, "kisi", "", friend];
    for (const other of [...wrong, "kisiRVUZ23Xo6pDTcEp4CDjBz8wDazLJBkjBt"]) {
      expect(parseKisinodeAddress(other), other).toBeNull();
    }
  });
});

describe("the wallets that an app finds", () => {
  const request = async ({ method }: { method: string }) =>
    method === "eth_chainId" ? "0x1562" : ["0x1111111111111111111111111111111111111111"];

  it("have the one of Kisinode, if the app uses that network", () => {
    expect(find(["eip155:1", kisinode]).map(({ name }) => name)).toEqual(["Kisinode"]);
    stop();
    expect(find(["eip155:1"])).toEqual([]);
  });

  it("do not have extensions that could only show an address without an owner", async () => {
    const remove = announce("fox", { request });
    expect(find([kisinode]).map(({ name }) => name)).toEqual(["Kisinode"]);
    stop();
    const [fox, own] = find([kisinode, "eip155:10"]);
    expect([fox?.name, own?.name]).toEqual(["fox", "Kisinode"]);
    if (!fox) throw new Error("There is no extension");
    const session = await connectExtension(fox, { chains: [kisinode, "eip155:10"] });
    expect(session.accounts).toEqual(["eip155:10:0x1111111111111111111111111111111111111111"]);
    await expect(connectExtension(fox, { chains: [kisinode] })).rejects.toMatchObject({
      code: "invalid_argument",
    });
    remove();
  });

  it("have the one that the app announces itself, instead of the public one", () => {
    const remove = announce("local", { request, isKisinode: true });
    expect(find([kisinode]).map(({ name }) => name)).toEqual(["local"]);
    stop();
    expect(find(["eip155:1"]), "it knows no other network").toEqual([]);
    remove();
  });
});

describe("the Kisinode wallet", () => {
  it("connects in a window, and only on its own network", async () => {
    const session = await connect();
    expect(session.accounts).toEqual([`${kisinode}:${wallet.account}`]);
    expect(wallet.calls).toEqual([{ method: "connect", params: {} }]);
    const [opened] = wallet.windows;
    expect(opened?.url).toBe("https://kisinode.kevincode.space/connect");
    expect(opened?.features).toContain("popup");
  });

  it("opens its window at once, because browsers want that", () => {
    void connect();
    expect(wallet.windows).toHaveLength(1);
  });

  it("comes back without a window, until the user disconnects", async () => {
    const chains = [kisinode];
    const again = () => connectExtension(createKisinodeWallet(), { chains, silent: true });
    await expect(again()).rejects.toMatchObject({ code: "rejected" });
    const session = await connect();
    expect((await again()).accounts).toEqual(session.accounts);
    expect(wallet.windows).toHaveLength(1);
    await session.disconnect();
    expect(localStorage).toHaveLength(0);
    await expect(again()).rejects.toMatchObject({ code: "rejected" });
  });

  it("says why it did not connect", async () => {
    wallet.isBlocked = true;
    await expect(connect()).rejects.toMatchObject({ name: "JabatError", code: "blocked" });
    wallet.isBlocked = false;
    wallet.isClosed = true;
    await expect(connect()).rejects.toMatchObject({ name: "JabatError", code: "rejected" });
  });

  it("listens to nobody else", async () => {
    vi.useFakeTimers();
    wallet.origin = "https://evil.example";
    let hasAnswer = false;
    void connect().finally(() => {
      hasAnswer = true;
    });
    await vi.advanceTimersByTimeAsync(2_000);
    expect(hasAnswer).toBe(false);
    expect(wallet.calls).toEqual([]);
    vi.useRealTimers();
  });

  it("signs messages and typed data", async () => {
    const session = await connect();
    const from = wallet.account;
    wallet.answer = () => "0x5167";
    const ask = (method: string, params: unknown[]) =>
      session.request({ chainId: kisinode, method, params });
    await expect(ask("personal_sign", ["0x48656c6c6f", from])).resolves.toBe("0x5167");
    await expect(ask("eth_signTypedData_v4", [from, { domain: {} }])).resolves.toBe("0x5167");
    expect(wallet.calls.slice(1)).toEqual([
      { method: "signMessage", params: { from, message: "0x48656c6c6f" } },
      { method: "signTypedData", params: { from, data: '{"domain":{}}' } },
    ]);
  });

  it("sends one call, or several in one transaction that anyone can follow", async () => {
    const session = await connect();
    const from = wallet.account;
    const transaction = { from, to: friend, value: "0x5" };
    const sent = session.request({
      chainId: kisinode,
      method: "eth_sendTransaction",
      params: [transaction],
    });
    await expect(sent).resolves.toBe(hash);
    const id = await sendCalls(session, {
      chainId: kisinode,
      from,
      calls: [
        { to: friend, value: 1n },
        { to: friend, data: "0x1234" },
      ],
      isAtomic: true,
    });
    expect(parseCallsId(id)).toEqual([hash]);
    expect(wallet.calls.slice(1).map(({ params }) => params)).toEqual([
      { from, calls: [{ to: friend, value: "0x5", data: "0x" }] },
      {
        from,
        calls: [
          { to: friend, value: "0x1", data: "0x" },
          { to: friend, value: "0x0", data: "0x1234" },
        ],
      },
    ]);
    const fetchReceipt = async () => ({ status: "0x1" });
    await expect(getCallsStatus(session, { chainId: kisinode, id, fetchReceipt })).resolves.toEqual(
      {
        outcome: "confirmed",
        transactions: [hash],
      },
    );
  });

  it("refuses what the network cannot do, without a window", async () => {
    const session = await connect();
    const ask = (method: string, params: unknown[] = []) =>
      session.request({ chainId: kisinode, method, params });
    const calls = Array(17).fill({ to: friend });
    await expect(ask("wallet_sendCalls", [{ calls }])).rejects.toMatchObject({ code: 5740 });
    await expect(ask("wallet_sendCalls", [{ calls: [] }])).rejects.toMatchObject({ code: -32602 });
    await expect(ask("eth_sendTransaction", [{ data: "0x60" }])).rejects.toThrow("contracts");
    for (const method of ["eth_sign", "eth_signTransaction", "eth_sendRawTransaction"]) {
      await expect(ask(method)).rejects.toMatchObject({ name: "RpcError", code: 4200 });
    }
    const provider = createEthereumProvider(session);
    const params = [{ chainId: "0x1" }];
    await expect(
      provider.request({ method: "wallet_switchEthereumChain", params }),
    ).rejects.toMatchObject({ code: 4902 });
    expect(wallet.windows).toHaveLength(1);
  });

  it("ends the session when the user has disconnected the website there", async () => {
    const session = await connect();
    const onDisconnect = vi.fn();
    session.onDisconnect(onDisconnect);
    wallet.answer = () => {
      throw { code: 4001, message: "no" };
    };
    const sign = () =>
      session.request({ chainId: kisinode, method: "personal_sign", params: ["0x", "0x"] });
    await expect(sign()).rejects.toMatchObject({ name: "RpcError", code: 4001 });
    expect(onDisconnect).not.toHaveBeenCalled();
    wallet.answer = () => {
      throw { code: 4100, message: "not connected" };
    };
    await expect(sign()).rejects.toThrow();
    expect(onDisconnect).toHaveBeenCalledOnce();
  });

  it("asks the network for everything else", async () => {
    const session = await connect();
    const answers: Record<string, unknown> = {
      eth_blockNumber: { result: "0x10" },
      eth_getTransactionReceipt: { result: { status: "0x0", transactionHash: hash } },
      eth_call: { error: { code: 3, message: "execution reverted" } },
    };
    const fetch = vi.fn(async (_url: string, init: RequestInit) =>
      Response.json(answers[JSON.parse(String(init.body)).method]),
    );
    vi.stubGlobal("fetch", fetch);
    const ask = (method: string, params: unknown[] = []) =>
      session.request({ chainId: kisinode, method, params });
    await expect(ask("eth_blockNumber")).resolves.toBe("0x10");
    expect(fetch.mock.lastCall?.[0]).toBe("https://rpc.kevincode.space");
    await expect(ask("eth_call", [{}])).rejects.toMatchObject({ name: "RpcError", code: 3 });
    const batch = [{ calls: [{ to: friend }] }];
    const { id } = (await ask("wallet_sendCalls", batch)) as { id: string };
    await expect(ask("wallet_getCallsStatus", [id])).resolves.toMatchObject({
      status: 500,
      atomic: true,
      receipts: [{ transactionHash: hash }],
    });
  });

  it("works on one request at a time", async () => {
    const { provider } = createKisinodeWallet();
    wallet.answer = () => new Promise(() => {});
    const sign = () => provider.request({ method: "personal_sign", params: ["0x", "0x"] });
    const first = sign();
    void sign().catch(() => {});
    await expect(first).rejects.toMatchObject({ code: 4001 });
  });
});

describe("signing in with Kisinode", () => {
  const request = {
    domain: "app.example",
    uri: "https://app.example/",
    nonce: "abcdef123456",
    issuedAt: new Date().toISOString(),
  };
  const message = createSignInMessage({ ...request, account: `${kisinode}:${key.address}` });
  const digest = hashMessage(message).slice(2);
  const signature = "ab".repeat(2_420);
  const [yes, no] = [`0x${"1".padStart(64, "0")}`, `0x${"0".repeat(64)}`];
  const withKey = "0x0000000000000000000000000000000000004b01";
  const forAccount = "0x0000000000000000000000000000000000004b02";
  /** What the network was asked, and what it answers. */
  let calls: { to: string; data: string }[];
  let answer: string;
  let count: string;

  const check = (signature: string, changes: object = {}) =>
    verifySignIn({
      message,
      signature: `0x${signature}`,
      domain: request.domain,
      nonce: request.nonce,
      rpcUrls: { [kisinode]: "https://kisinode.example" },
      ...changes,
    });

  beforeEach(() => {
    calls = [];
    answer = yes;
    count = "0x0";
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
      expect(url).toBe("https://kisinode.example");
      const { method, params } = JSON.parse(String(init.body));
      if (method === "eth_getTransactionCount") return Response.json({ result: count });
      calls.push(params[0]);
      return Response.json({ result: answer });
    });
  });

  it("asks the network, which knows the key of the account", async () => {
    await expect(check(signature)).resolves.toMatchObject({ chainId: kisinode });
    const account = key.address.slice(2).padStart(64, "0");
    expect(calls).toEqual([{ to: forAccount, data: `0x${account}${digest}${signature}` }]);
    answer = no;
    await expect(check(signature)).rejects.toMatchObject({ code: "invalid_signature" });
    // What a network without this function answers.
    answer = "0x";
    await expect(check(signature)).rejects.toMatchObject({ code: "invalid_signature" });
  });

  it("takes the key from the wallet if the account is new", async () => {
    const signed = signature + key.publicKey;
    await expect(check(signed)).resolves.toMatchObject({ chainId: kisinode });
    expect(calls).toEqual([{ to: withKey, data: `0x${digest}${signed}` }]);
    answer = no;
    await expect(check(signed)).rejects.toMatchObject({ code: "invalid_signature" });
    answer = yes;
    // It has sent something since, so it could have another key by now.
    count = "0x1";
    await expect(check(signed)).rejects.toMatchObject({ code: "invalid_signature" });
  });

  it("does not take the key of someone else", async () => {
    const other = `${key.publicKey.slice(0, -2)}00`;
    expect(other).not.toBe(key.publicKey);
    await expect(check(signature + other)).rejects.toMatchObject({ code: "invalid_signature" });
    expect(calls.filter(({ to }) => to === withKey)).toEqual([]);
  });

  it("needs an endpoint, and says so", async () => {
    await expect(check(signature, { rpcUrls: {} })).rejects.toMatchObject({
      code: "invalid_signature",
      message: expect.stringContaining("rpcUrls"),
    });
    expect(calls).toEqual([]);
  });
});
