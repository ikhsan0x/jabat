import { encodeFunctionData, erc20Abi, multicall3Abi, toHex } from "viem";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { decodeAggregate, encodeAggregate } from "../src/networks/abi.ts";
import { EthereumReader } from "../src/networks/ethereum.ts";
import { describeNetwork, type NetworkConfig } from "../src/networks/network.ts";
import { lists } from "../src/tokens/lists.ts";
import { fetchHoldings, findToken, listTokens } from "../src/tokens/tokens.ts";
import { FakeChain } from "./fake-chain.ts";

const me = "0x1111111111111111111111111111111111111111";
const usdc = "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48";
const usdt = "0xdAC17F958D2ee523a2206206994597C13D831ec7";
const mine = { address: "0x3333333333333333333333333333333333333333", symbol: "MINE", decimals: 2 };
const ethereum = (config: NetworkConfig = {}) =>
  describeNetwork("eip155:1", { rpcUrl: "https://ethereum.example", ...config });

let chain: FakeChain;
beforeEach(() => {
  chain = new FakeChain();
  chain.tokens[usdc.toLowerCase()] = { decimals: 6, balances: { [me]: 5_000_000n } };
  chain.tokens[usdt.toLowerCase()] = { decimals: 6, balances: { [me]: 7n } };
  chain.tokens[mine.address] = { decimals: 2, balances: { [me]: 100n } };
  vi.stubGlobal("fetch", chain.fetch);
});
afterEach(() => vi.unstubAllGlobals());

describe("the lists", () => {
  it.each(Object.keys(lists))("%s has no mistakes that show", async (chainId) => {
    const tokens = await listTokens(describeNetwork(chainId));
    expect(tokens.length).toBeGreaterThan(2);
    const isSolana = chainId.startsWith("solana:");
    for (const { address, symbol, name, decimals, usdFeed } of tokens) {
      expect(address).toMatch(isSolana ? /^[1-9A-HJ-NP-Za-km-z]{32,44}$/ : /^0x[0-9a-fA-F]{40}$/);
      // Something that could be mistaken for the text around it, or for a link, must not be in here.
      expect(symbol).toMatch(/^[\w$+.₮-]{1,14}$/);
      expect(name).toMatch(/^[^\p{Cc}\p{Bidi_Control}<>]{1,60}$/u);
      expect(decimals).toBeGreaterThanOrEqual(0);
      expect(decimals).toBeLessThanOrEqual(36);
      if (usdFeed) expect(usdFeed).toMatch(/^0x[0-9a-fA-F]{40}$/);
    }
    const addresses = tokens.map(({ address }) => (isSolana ? address : address.toLowerCase()));
    expect(new Set(addresses).size).toBe(addresses.length);
  });

  it("start with the tokens of the app, whose word counts", async () => {
    const own = { ...mine, address: usdc.toLowerCase(), symbol: "OWN" };
    const tokens = await listTokens(ethereum({ tokens: [mine, own] }));
    expect(tokens.slice(0, 2).map(({ symbol }) => symbol)).toEqual(["MINE", "OWN"]);
    expect(tokens.filter(({ address }) => address.toLowerCase() === own.address)).toHaveLength(1);
    expect(await listTokens(ethereum({ tokens: [mine], hasKnownTokens: false }))).toEqual([
      { ...mine, name: "MINE" },
    ]);
    expect(await listTokens(describeNetwork("eip155:777"))).toEqual([]);
    expect((await findToken(ethereum(), usdt.toLowerCase()))?.symbol).toBe("USDT");
    expect(await findToken(ethereum(), me)).toBeNull();
  });
});

describe("fetchHoldings", () => {
  const symbols = async (network = ethereum({ tokens: [mine] })) =>
    (await fetchHoldings(network, me, await listTokens(network))).map(
      ({ token, value }) => `${value} ${token.symbol}`,
    );

  it("looks through the whole list with one request", async () => {
    expect((await symbols()).sort()).toEqual(["100 MINE", "5000000 USDC", "7 USDT"]);
    expect(chain.calls).toHaveLength(1);
  });

  it("asks in parts if the endpoint finds that too large", async () => {
    chain.limit = 80_000;
    expect((await symbols()).sort()).toEqual(["100 MINE", "5000000 USDC", "7 USDT"]);
    expect(chain.calls.filter(({ size }) => size <= chain.limit).length).toBeGreaterThan(1);
  });

  it("gives up soon if the endpoint is away, or refuses everything", async () => {
    chain.isDown = true;
    await expect(symbols()).rejects.toThrow("Failed to fetch");
    expect(chain.calls).toHaveLength(1);
    chain.isDown = false;
    chain.limit = 0;
    await expect(symbols()).rejects.toThrow("status 413");
    expect(chain.calls.length).toBeLessThan(20);
  });

  it("asks for each on its own where there is no Multicall3, if there are few", async () => {
    chain.hasMulticall = false;
    const few = [mine, { address: usdc, symbol: "USDC", decimals: 6 }];
    expect(await symbols(ethereum({ tokens: few, hasKnownTokens: false }))).toEqual([
      "100 MINE",
      "5000000 USDC",
    ]);
    await expect(symbols()).rejects.toThrow("no Multicall3");
  });

  it("adds up the accounts of a token on Solana, and leaves out what nobody knows", async () => {
    const mint = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
    const account = (mint: string, amount: string) => ({
      account: { data: { parsed: { info: { mint, tokenAmount: { amount } } } } },
    });
    let round = 0;
    vi.stubGlobal("fetch", async () =>
      Response.json({
        result: {
          value: round++ ? [] : [account(mint, "5"), account(mint, "7"), account(me, "9")],
        },
      }),
    );
    const solana = describeNetwork("solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp", {
      rpcUrl: "https://solana.example",
    });
    expect(await symbols(solana)).toEqual(["12 USDC"]);
  });
});

describe("many calls in one", () => {
  const calls = [usdc, usdt, me].map((to, index) => ({
    to,
    data: index === 2 ? "0x" : `0x70a08231${toHex(BigInt(me), { size: 32 }).slice(2)}`,
  }));

  it("are written like viem writes them", () => {
    const args = calls.map(({ to, data }) => ({
      target: to as `0x${string}`,
      allowFailure: true,
      callData: data as `0x${string}`,
    }));
    expect(encodeAggregate(calls)).toBe(
      encodeFunctionData({
        abi: multicall3Abi,
        functionName: "aggregate3",
        args: [args],
      }).toLowerCase(),
    );
    expect(calls[0]?.data).toBe(
      encodeFunctionData({ abi: erc20Abi, functionName: "balanceOf", args: [me] }),
    );
  });

  it("are not believed when the answer makes no sense", () => {
    const word = (value: number | string) => value.toString(16).padStart(64, "0");
    for (const answer of [
      "",
      "ff",
      word(32),
      word(32) + word(2),
      word(32) + word(1),
      word(32) + word(1) + "f".repeat(64),
      word(32) + word(1) + word(32) + word(1) + word(64) + word(99),
      word(32) + word(1) + word(32) + word(1) + "f".repeat(64),
    ]) {
      expect(() => decodeAggregate(answer, 1)).toThrow();
    }
  });
});

describe("prices", () => {
  const feeds = [`0x${"a".repeat(40)}`, `0x${"b".repeat(40)}`, `0x${"c".repeat(40)}`];

  it("come with one request, and are remembered", async () => {
    const [first = "", second = "", third = ""] = feeds;
    chain.prices[first] = 100_000_000n;
    chain.prices[second] = -5n;
    const reader = new EthereumReader(ethereum());
    expect(await reader.pricesOf(feeds)).toEqual(new Map([[first, 100_000_000n]]));
    expect(await reader.priceOf(first)).toBe(100_000_000n);
    expect(await reader.priceOf(third)).toBeNull();
    expect(chain.calls).toHaveLength(1);
  });

  it("are missing when Ethereum is away, or not in the config", async () => {
    chain.isDown = true;
    expect((await new EthereumReader(ethereum()).pricesOf(feeds)).size).toBe(0);
    const nowhere = new EthereumReader(describeNetwork("eip155:1"));
    expect((await nowhere.pricesOf(feeds)).size).toBe(0);
    expect(chain.calls).toHaveLength(1);
  });
});
