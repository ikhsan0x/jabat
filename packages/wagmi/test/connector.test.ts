import { openPairing, type RequestHandler, RpcError, type WalletSession } from "@jabat/core";
import {
  connect,
  createConfig,
  createStorage,
  disconnect,
  getAccount,
  getCallsStatus,
  getCapabilities,
  reconnect,
  sendCalls,
  signMessage,
  switchChain,
} from "@wagmi/core";
import { createWalletClient, custom, type Hex, http, type Transport, verifyMessage } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { mainnet, optimism, polygon } from "viem/chains";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRelay } from "../../core/test/memory-relay.ts";
import { jabat } from "../src/index.ts";

const account = privateKeyToAccount(generatePrivateKey());

let relay: MemoryRelay;
let stored: Map<string, string>;
/** How the page reads Ethereum. */
let ethereum: Transport;
let answer: RequestHandler;

beforeEach(() => {
  relay = new MemoryRelay();
  stored = new Map();
  ethereum = http();
  answer = sign;
});

/** What a page creates each time it loads. */
function loadPage() {
  const config = createConfig({
    chains: [mainnet, optimism, polygon],
    multiInjectedProviderDiscovery: false,
    transports: { [mainnet.id]: ethereum, [optimism.id]: http(), [polygon.id]: http() },
    storage: createStorage({
      storage: {
        getItem: (key) => stored.get(key) ?? null,
        setItem: (key, value) => void stored.set(key, value),
        removeItem: (key) => void stored.delete(key),
      },
    }),
    connectors: [
      jabat({
        relayUrl: "wss://relay.example",
        metadata: { name: "Example", url: "https://app.example" },
        connectTransport: relay.connect,
      }),
    ],
  });
  const [connector] = config.connectors;
  if (!connector) throw new Error("wagmi did not create the connector");
  /** Resolves with the URI that the page would show. */
  const nextUri = () =>
    new Promise<string>((resolve) => {
      connector.emitter.on("message", ({ type, data }) => {
        if (type === "display_uri") resolve(data as string);
      });
    });
  return { config, connector, nextUri };
}

/** A wallet that really signs. */
const sign: RequestHandler = async ({ method, params }) => {
  if (method !== "personal_sign") throw new RpcError(4200, `Unsupported method: ${method}`);
  return account.signMessage({ message: { raw: (params as [Hex])[0] } });
};

async function approve(uri: string, chainIds: readonly number[] = [1, 10]): Promise<WalletSession> {
  const proposal = await openPairing(uri, { connectTransport: relay.connect });
  return proposal.approve({
    accounts: chainIds.map((id) => `eip155:${id}:${account.address}`),
    onRequest: answer,
  });
}

async function connectPage(chainId?: number) {
  const page = loadPage();
  const uri = page.nextUri();
  const result = connect(page.config, {
    connector: page.connector,
    ...(chainId !== undefined && { chainId: chainId as 1 }),
  });
  const wallet = await approve(await uri);
  await result;
  return { ...page, wallet };
}

describe("jabat connector", () => {
  it("connects, and signs so that the signature is valid", async () => {
    const { config } = await connectPage();
    expect(getAccount(config)).toMatchObject({
      status: "connected",
      address: account.address,
      chainId: 1,
    });
    const signature = await signMessage(config, { message: "Hello" });
    expect(await verifyMessage({ address: account.address, message: "Hello", signature })).toBe(
      true,
    );
  });

  it("starts on the chain that was asked for, and switches to approved ones", async () => {
    const { config } = await connectPage(10);
    expect(getAccount(config).chainId).toBe(10);
    await switchChain(config, { chainId: 1 });
    expect(getAccount(config).chainId).toBe(1);
    await expect(switchChain(config, { chainId: polygon.id })).rejects.toMatchObject({
      name: "SwitchChainError",
    });
    expect(getAccount(config).chainId).toBe(1);
  });

  it("reconnects after a reload without a new pairing", async () => {
    await connectPage();
    const { config } = loadPage();
    await reconnect(config);
    expect(getAccount(config)).toMatchObject({ status: "connected", address: account.address });
    await expect(signMessage(config, { message: "Again" })).resolves.toMatch(/^0x/);
  });

  it("does not start a pairing when it only reconnects", async () => {
    const { config } = loadPage();
    await reconnect(config);
    expect(getAccount(config).status).toBe("disconnected");
    expect(relay.published).toHaveLength(0);
  });

  it("disconnects from both sides, and forgets the session", async () => {
    const first = await connectPage();
    const onDisconnect = vi.fn();
    first.wallet.onDisconnect(onDisconnect);
    await disconnect(first.config);
    await vi.waitFor(() => expect(onDisconnect).toHaveBeenCalledOnce());
    expect([...stored.keys()].filter((key) => key.includes("jabat"))).toEqual([]);

    const second = await connectPage();
    await second.wallet.disconnect();
    await vi.waitFor(() => expect(getAccount(second.config).status).toBe("disconnected"));
    expect([...stored.keys()].filter((key) => key.includes("jabat"))).toEqual([]);
  });

  it("reports a refusal and a closed QR code as a rejection by the user", async () => {
    for (const giveUp of ["wallet", "app"]) {
      const { config, connector, nextUri } = loadPage();
      const uri = nextUri();
      const result = expect(connect(config, { connector })).rejects.toMatchObject({
        name: "UserRejectedRequestError",
      });
      if (giveUp === "wallet") {
        await (await openPairing(await uri, { connectTransport: relay.connect })).reject();
      } else {
        await uri;
        (connector as unknown as { cancelPairing(): void }).cancelPairing();
      }
      await result;
      expect(getAccount(config).status).toBe("disconnected");
    }
  });

  it("sends batches with a wallet that knows none, and follows them without it", async () => {
    const [first, second] = [`0x${"a".repeat(64)}`, `0x${"b".repeat(64)}`];
    const hashes = [first, second];
    answer = vi.fn(async ({ method }) => {
      if (method !== "eth_sendTransaction") throw new RpcError(4200, "Unsupported");
      return hashes.shift();
    });
    const receipts: Record<string, object> = {};
    ethereum = custom({
      request: async ({ method, params }: { method: string; params: [string] }) => {
        if (method !== "eth_getTransactionReceipt") throw new Error(`Not expected: ${method}`);
        return receipts[params[0]] ?? null;
      },
    });
    const { config } = await connectPage();
    expect(await getCapabilities(config)).toEqual({});
    const calls = [{ to: account.address }, { to: account.address, value: 1n }] as const;
    await expect(sendCalls(config, { calls, forceAtomic: true })).rejects.toThrow("atomic");
    expect(answer).not.toHaveBeenCalled();
    const { id } = await sendCalls(config, { calls });
    expect(answer).toHaveBeenCalledTimes(2);
    expect(await getCallsStatus(config, { id })).toMatchObject({ status: "pending" });
    for (const hash of [first, second]) {
      receipts[hash] = { status: "0x1", blockNumber: "0x1", gasUsed: "0x1" };
    }
    expect(await getCallsStatus(config, { id })).toMatchObject({ status: "success", chainId: 1 });
    expect(answer).toHaveBeenCalledTimes(2);
  });

  it("gives viem a provider that works by itself", async () => {
    const { connector } = await connectPage();
    const provider = await connector.getProvider();
    const client = createWalletClient({
      account: account.address,
      chain: mainnet,
      transport: custom(provider as Parameters<typeof custom>[0]),
    });
    expect(await client.getAddresses()).toEqual([account.address]);
    const signature = await client.signMessage({ message: "From viem" });
    expect(await verifyMessage({ address: account.address, message: "From viem", signature })).toBe(
      true,
    );
  });
});
