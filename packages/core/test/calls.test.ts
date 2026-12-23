import { createWalletClient, custom, type EIP1193RequestFn, type Hex } from "viem";
import { sendCalls as viemSendCalls, getCallsStatus as viemStatus } from "viem/actions";
import { mainnet } from "viem/chains";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  type Capabilities,
  createCallsId,
  createEthereumProvider,
  createPairing,
  getCallsStatus,
  getCapabilities,
  openPairing,
  parseCallsId,
  RpcError,
  resumeAppSession,
  sendCalls,
  type WalletRequest,
} from "../src/index.ts";
import { MemoryRelay } from "./memory-relay.ts";

const from = "0x1111111111111111111111111111111111111111";
const to = "0x2222222222222222222222222222222222222222";
const chainId = "eip155:1";
const hash = (digit: string): Hex => `0x${digit.repeat(64)}`;
const calls = [{ to, value: 5n }, { to, data: "0xdeadbeef" }, { to }];
const options = { chainId, from, calls };
const declined = new RpcError(4001, "The user declined");

/** A wallet that can do what it says, and remembers what it was asked. */
class Wallet {
  capabilities: unknown = undefined;
  /** What it answers to each transaction. */
  answers: unknown[] = [hash("a"), hash("b"), hash("c")];
  batch: unknown = { id: "0xbatch" };
  status: unknown = { status: 100 };
  readonly asked: WalletRequest[] = [];

  readonly request = vi.fn(async (request: WalletRequest): Promise<unknown> => {
    this.asked.push(request);
    const answer = this.#answer(request.method);
    if (answer instanceof Error) throw answer;
    return answer;
  });

  #answer(method: string): unknown {
    if (method === "wallet_getCapabilities") {
      return this.capabilities ?? new RpcError(4200, "Unsupported");
    }
    if (method === "wallet_sendCalls") return this.batch;
    if (method === "wallet_getCallsStatus") return this.status;
    if (method === "eth_sendTransaction") return this.answers.shift();
    return new RpcError(4200, "Unsupported");
  }

  /** The names of the requests, without the question what it can do. */
  get methods(): string[] {
    return this.asked.map(({ method }) => method).filter((method) => !/Capabilities/.test(method));
  }
}

let wallet: Wallet;
beforeEach(() => {
  wallet = new Wallet();
});

describe("sendCalls", () => {
  it("makes one request if the wallet knows batches", async () => {
    for (const status of ["supported", "ready", "unsupported"]) {
      wallet = new Wallet();
      wallet.capabilities = { "0x1": { atomic: { status } } };
      expect(await sendCalls(wallet, options)).toBe("0xbatch");
      expect(wallet.methods).toEqual(["wallet_sendCalls"]);
      expect(wallet.asked.at(-1)).toEqual({
        chainId,
        method: "wallet_sendCalls",
        params: [
          {
            version: "2.0.0",
            chainId: "0x1",
            from,
            atomicRequired: false,
            calls: [
              { to, value: "0x5" },
              { to, data: "0xdeadbeef", value: "0x0" },
              { to, value: "0x0" },
            ],
          },
        ],
      });
    }
  });

  it("asks for one after the other if it does not", async () => {
    const id = await sendCalls(wallet, options);
    expect(wallet.methods).toEqual(Array(3).fill("eth_sendTransaction"));
    expect(wallet.asked.at(-2)).toEqual({
      chainId,
      method: "eth_sendTransaction",
      params: [{ from, to, data: "0xdeadbeef", value: "0x0" }],
    });
    expect(parseCallsId(id)).toEqual([hash("a"), hash("b"), hash("c")]);
  });

  it("does so as well if the wallet promised too much", async () => {
    wallet.capabilities = { "0x1": { atomic: { status: "supported" } } };
    for (const code of [4200, -32601]) {
      wallet.answers = [hash("a"), hash("b"), hash("c")];
      wallet.batch = new RpcError(code, "Unsupported");
      expect(parseCallsId(await sendCalls(wallet, options))).toHaveLength(3);
      // But never when the app needs all or nothing.
      const sent = wallet.methods.filter((method) => method === "eth_sendTransaction").length;
      await expect(sendCalls(wallet, { ...options, isAtomic: true })).rejects.toMatchObject({
        code,
      });
      expect(wallet.methods.filter((method) => method === "eth_sendTransaction")).toHaveLength(
        sent,
      );
    }
  });

  it("never sends parts of what has to happen as a whole", async () => {
    for (const capabilities of [
      undefined,
      {},
      { "0x1": { atomic: { status: "unsupported" } } },
      { "0xa": { atomic: { status: "supported" } } },
      { "0x1": { atomic: "supported" } },
    ]) {
      wallet = new Wallet();
      wallet.capabilities = capabilities;
      await expect(sendCalls(wallet, { ...options, isAtomic: true })).rejects.toMatchObject({
        code: 5760,
      });
      expect(wallet.methods).toEqual([]);
    }
    for (const capabilities of [
      { "0x1": { atomic: { status: "ready" } } },
      { "0x0": { atomic: { status: "supported" } } },
    ]) {
      wallet = new Wallet();
      wallet.capabilities = capabilities;
      await sendCalls(wallet, { ...options, isAtomic: true });
      expect(wallet.asked.at(-1)).toMatchObject({ params: [{ atomicRequired: true }] });
    }
  });

  it("does not ask again after the user declined the whole batch", async () => {
    wallet.capabilities = { "0x1": { atomic: { status: "ready" } } };
    wallet.batch = declined;
    await expect(sendCalls(wallet, options)).rejects.toBe(declined);
    expect(wallet.methods).toEqual(["wallet_sendCalls"]);
  });

  it("stops when the user stops, and remembers what was sent", async () => {
    wallet.answers = [hash("a"), declined, hash("c")];
    expect(parseCallsId(await sendCalls(wallet, options))).toEqual([hash("a"), null, null]);
    expect(wallet.methods).toHaveLength(2);
    wallet = new Wallet();
    wallet.answers = [declined];
    await expect(sendCalls(wallet, options)).rejects.toBe(declined);
    expect(wallet.methods).toHaveLength(1);
  });

  it("waits between the transactions if the app wants that", async () => {
    const order: string[] = [];
    wallet.request.mockImplementation(async ({ method }) => {
      if (method !== "eth_sendTransaction") throw declined;
      order.push("sent");
      return hash("a");
    });
    const waitBetween = vi.fn(async () => {
      await new Promise((resolve) => setTimeout(resolve, 5));
      order.push("confirmed");
    });
    await sendCalls(wallet, { ...options, waitBetween });
    expect(order).toEqual(["sent", "confirmed", "sent", "confirmed", "sent"]);
    // The next would build on something that did not happen.
    waitBetween.mockRejectedValue(new Error("It failed"));
    expect(parseCallsId(await sendCalls(wallet, { ...options, waitBetween }))).toEqual([
      hash("a"),
      null,
      null,
    ]);
  });

  it("needs something to send, on a chain that has transactions of this kind", async () => {
    await expect(sendCalls(wallet, { ...options, calls: [] })).rejects.toThrow("empty");
    await expect(sendCalls(wallet, { ...options, chainId: "solana:x" })).rejects.toThrow("eip155");
    expect(wallet.methods).toEqual([]);
  });
});

describe("the id of a batch", () => {
  it("is the one that viem creates", async () => {
    const client = createWalletClient({
      account: from,
      chain: mainnet,
      transport: custom({
        request: (async ({ method }: { method: string }) => {
          if (method === "eth_chainId") return "0x1";
          if (method === "eth_sendTransaction") return wallet.answers.shift();
          throw new RpcError(-32601, "Not found");
        }) as EIP1193RequestFn,
      }),
    });
    const { id } = await viemSendCalls(client, {
      calls: calls.map(() => ({ to })) as never,
      experimental_fallback: true,
    });
    expect(id).toBe(createCallsId(chainId, [hash("a"), hash("b"), hash("c")]));
  });

  it("is understood by viem, whatever happened", async () => {
    const receipts: Record<string, Hex> = { [hash("a")]: "0x1", [hash("b")]: "0x0" };
    const fetchReceipt = async (transaction: string) => {
      const status = receipts[transaction];
      return status ? { status, blockNumber: "0x1", gasUsed: "0x1" } : null;
    };
    const client = createWalletClient({
      transport: custom({
        request: (async ({ params }: { params: [string] }) =>
          fetchReceipt(params[0])) as EIP1193RequestFn,
      }),
    });
    for (const [hashes, outcome, code] of [
      [[hash("a")], "confirmed", 200],
      [[hash("a"), hash("a")], "confirmed", 200],
      [[hash("b"), hash("b")], "failed", 500],
      [[hash("a"), hash("b")], "partial", 600],
      [[hash("a"), null], "partial", 600],
      [[hash("b"), null], "failed", 500],
      [[hash("a"), hash("c")], "pending", 100],
    ] as const) {
      const id = createCallsId(chainId, hashes);
      const status = await getCallsStatus(wallet, { chainId, id, fetchReceipt });
      expect(status).toEqual({ outcome, transactions: hashes.filter((item) => item !== null) });
      expect(await viemStatus(client, { id })).toMatchObject({ statusCode: code, chainId: 1 });
    }
    // The wallet was not needed for any of it.
    expect(wallet.asked).toEqual([]);
  });

  it("is not confused with one that the wallet made up", () => {
    for (const id of [
      "0x12",
      "",
      "batch",
      hash("a"),
      `0x${"5792".repeat(16)}`,
      `${hash("a")}${"5792".repeat(16)}`,
    ]) {
      expect(parseCallsId(id)).toBeNull();
    }
  });
});

describe("the status that the wallet tells", () => {
  it.each([
    [{ status: 100 }, "pending"],
    [{ status: 200, receipts: [{ transactionHash: hash("a") }, 5, {}] }, "confirmed"],
    [{ status: 400 }, "failed"],
    [{ status: 500 }, "failed"],
    [{ status: 600 }, "partial"],
    [{ status: "PENDING" }, "pending"],
    [{ status: "CONFIRMED" }, "confirmed"],
    [{}, "pending"],
    [null, "pending"],
  ])("%j", async (status, outcome) => {
    wallet.status = status;
    const answer = await getCallsStatus(wallet, {
      chainId,
      id: "0xbatch",
      fetchReceipt: async () => null,
    });
    expect(answer.outcome).toBe(outcome);
    expect(answer.transactions).toEqual(
      outcome === "confirmed" && status && "receipts" in status ? [hash("a")] : [],
    );
  });
});

describe("over a relay", () => {
  const capabilities: Capabilities = {
    "0x1": { atomic: { status: "supported" } },
    "0xa": { atomic: { status: "unsupported" } },
  };

  async function pair(approval: object) {
    const relay = new MemoryRelay();
    const onRequest = vi.fn(async (_: WalletRequest): Promise<unknown> => ({ id: "0xbatch" }));
    const pairing = await createPairing({
      relayUrl: "wss://relay.example",
      metadata: { name: "Example", url: "https://app.example" },
      chains: [chainId, "eip155:10"],
      connectTransport: relay.connect,
    });
    const proposal = await openPairing(pairing.uri, { connectTransport: relay.connect });
    const accounts = [`${chainId}:${from}`, `eip155:10:${from}`];
    const own = await proposal.approve({ accounts, onRequest, ...approval });
    return { session: await pairing.approval, own, onRequest, relay };
  }

  it("the app knows what the wallet can do without asking it, also after a reload", async () => {
    const { session, own, onRequest, relay } = await pair({ capabilities });
    own.close();
    const resumed = resumeAppSession(session.save(), { connectTransport: relay.connect });
    for (const page of [session, resumed]) {
      expect(await getCapabilities(page, chainId, from)).toEqual({
        atomic: { status: "supported" },
      });
      expect(await getCapabilities(page, "eip155:10", from)).toEqual({
        atomic: { status: "unsupported" },
      });
      const params = [from];
      expect(await page.request({ chainId, method: "wallet_getCapabilities", params })).toEqual(
        capabilities,
      );
    }
    expect(onRequest).not.toHaveBeenCalled();
  });

  it("a wallet that says nothing, or nonsense, can do nothing special", async () => {
    for (const approval of [
      {},
      { capabilities: { mainnet: {} } },
      { capabilities: { "0x1": 5 } },
    ]) {
      const { session, onRequest } = await pair(approval);
      expect(await getCapabilities(session, chainId, from)).toEqual({});
      expect(onRequest).not.toHaveBeenCalled();
    }
  });

  it("libraries can send batches to every wallet", async () => {
    const { session, onRequest } = await pair({});
    onRequest.mockImplementation(async ({ method }) => {
      if (method !== "eth_sendTransaction") throw new RpcError(4200, "Unsupported");
      return hash("a");
    });
    const read = vi.fn(async () => ({ status: "0x1", blockNumber: "0x1", gasUsed: "0x1" }));
    const provider = createEthereumProvider(session, { read });
    const client = createWalletClient({
      account: from,
      chain: mainnet,
      transport: custom(provider),
    });
    const sent = [{ to, value: 1n }, { to }] as never;
    const { id } = await viemSendCalls(client, { calls: sent });
    expect(onRequest).toHaveBeenCalledTimes(2);
    expect(await viemStatus(client, { id })).toMatchObject({ statusCode: 200 });
    expect(read).toHaveBeenCalledWith(1, {
      method: "eth_getTransactionReceipt",
      params: [hash("a")],
    });
    await expect(viemSendCalls(client, { calls: sent, forceAtomic: true })).rejects.toThrow(
      "atomic",
    );
    await expect(
      viemSendCalls(client, {
        calls: sent,
        capabilities: { paymasterService: { url: "x" } } as never,
      }),
    ).rejects.toThrow();
    expect(onRequest).toHaveBeenCalledTimes(2);
    await viemSendCalls(client, {
      calls: sent,
      capabilities: { paymasterService: { url: "x", optional: true } } as never,
    });
    expect(onRequest).toHaveBeenCalledTimes(4);
    for (const params of [undefined, [], [{}], [{ calls: 5 }], [{ calls: [{ value: "x" }] }]]) {
      await expect(provider.request({ method: "wallet_sendCalls", params })).rejects.toMatchObject({
        code: -32602,
      });
    }
  });

  it("a wallet that knows batches gets them as they are", async () => {
    const { session, onRequest } = await pair({ capabilities });
    const provider = createEthereumProvider(session);
    const params = [
      { version: "2.0.0", chainId: "0xa", from, calls: [{ to }], capabilities: { x: {} } },
    ];
    expect(await provider.request({ method: "wallet_sendCalls", params })).toEqual({
      id: "0xbatch",
    });
    expect(onRequest.mock.lastCall?.[0]).toEqual({
      chainId: "eip155:10",
      method: "wallet_sendCalls",
      params,
    });
  });
});
