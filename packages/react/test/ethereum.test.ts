import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EthereumReader, formatDollars } from "../src/networks/ethereum.ts";
import { describeNetwork } from "../src/networks/network.ts";

const address = "0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045";
/** What viem sends to find the name of the address, and what Ethereum answers. */
const question =
  "0x5d78a217000000000000000000000000000000000000000000000000000000000000004000000000000000" +
  "0000000000000000000000000000000000000000000000003c00000000000000000000000000000000000000" +
  "00000000000000000000000014d8dA6BF26964aF9D7eEd9e03E53415D37aA960450000000000000000000000" +
  "00";
const vitalik =
  "0x00000000000000000000000000000000000000000000000000000000000000600000000000000000000000" +
  "00231b0ee14048e9dccd1d247744d114a4eb5e8e63000000000000000000000000a58e81fe9b61b5c3fe2afd" +
  "33cf304c454abfc7cb000000000000000000000000000000000000000000000000000000000000000b766974" +
  "616c696b2e657468000000000000000000000000000000000000000000";
const FEED = "0x5f4eC3Df9cbd43714FE2740f5E3616155c5b8419";

const word = (value: bigint | number) =>
  BigInt.asUintN(256, BigInt(value)).toString(16).padStart(64, "0");
const seconds = () => Math.floor(Date.now() / 1000);
const round = (price: bigint, updatedAt = seconds()) =>
  `0x${[1n, price, 0, updatedAt, 1n].map(word).join("")}`;
/** The answer with another name in it. */
const named = (name: string) => {
  const bytes = new TextEncoder().encode(name);
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
  const padded = hex.padEnd(Math.ceil(hex.length / 64) * 64, "0");
  return `0x${[96, 0, 0, bytes.length].map(word).join("")}${padded}`;
};

let answer: unknown;
const fetch = vi.fn(async (_url: string, _init: RequestInit) => {
  if (answer instanceof Error) throw answer;
  return Response.json(answer);
});
let reader: EthereumReader;

beforeEach(() => {
  fetch.mockClear();
  vi.stubGlobal("fetch", fetch);
  reader = new EthereumReader(describeNetwork("eip155:1", { rpcUrl: "https://rpc.example" }));
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("names", () => {
  it("are looked up like viem does it, once", async () => {
    answer = { result: vitalik };
    const names = await Promise.all([reader.nameOf(address), reader.nameOf(address)]);
    expect(names).toEqual(["vitalik.eth", "vitalik.eth"]);
    expect(await reader.nameOf(address)).toBe("vitalik.eth");
    expect(fetch).toHaveBeenCalledOnce();
    const { method, params } = JSON.parse(String(fetch.mock.lastCall?.[1].body));
    expect(method).toBe("eth_call");
    expect(params[0]).toEqual({
      to: "0xeeeeeeee14d718c2b47d9923deab1335e144eeee",
      data: question.toLowerCase(),
    });
  });

  it("are missing for most people", async () => {
    answer = { result: named("") };
    expect(await reader.nameOf(address)).toBeNull();
    await reader.nameOf(address);
    expect(fetch).toHaveBeenCalledOnce();
  });

  it("do not count if they belong to someone else, which the contract refuses", async () => {
    answer = { error: { code: 3, message: "execution reverted", data: "0xef9c03ce" } };
    expect(await Promise.all([reader.nameOf(address), reader.nameOf(address)])).toEqual([
      null,
      null,
    ]);
  });

  it("are asked for again after the network failed", async () => {
    answer = new Error("offline");
    expect(await reader.nameOf(address)).toBeNull();
    answer = { result: vitalik };
    expect(await reader.nameOf(address)).toBe("vitalik.eth");
  });

  it("cannot disturb the text around them", async () => {
    for (const name of ["two words.eth", "line\nbreak.eth", "\u202Ehte.kilativ", "\u0000.eth"]) {
      const fresh = new EthereumReader(
        describeNetwork("eip155:1", { rpcUrl: "https://x.example" }),
      );
      answer = { result: named(name) };
      expect(await fresh.nameOf(address)).toBeNull();
    }
    answer = { result: named("\u{1F468}\u200D\u{1F4BB}.eth") };
    expect(await reader.nameOf(address)).toBe("\u{1F468}\u200D\u{1F4BB}.eth");
  });

  it("exist only for Ethereum addresses, and only with an RPC URL", async () => {
    expect(await reader.nameOf("4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU")).toBeNull();
    const offline = new EthereumReader(describeNetwork("eip155:1"));
    expect(await offline.nameOf(address)).toBeNull();
    expect(await offline.priceOf(FEED)).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe("prices", () => {
  it("are kept for a minute", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    answer = { result: round(155_491_000_000n) };
    expect(await reader.priceOf(FEED)).toBe(155_491_000_000n);
    answer = { result: round(160_000_000_000n) };
    expect(await reader.priceOf(FEED)).toBe(155_491_000_000n);
    vi.setSystemTime(Date.now() + 61_000);
    expect(await reader.priceOf(FEED)).toBe(160_000_000_000n);
  });

  it.each([
    ["the feed stopped", () => ({ result: round(1n, seconds() - 27 * 60 * 60) })],
    ["the feed never started", () => ({ result: round(0n, 0) })],
    ["the price is negative", () => ({ result: round(-5n) })],
    ["there is no such contract", () => ({ result: "0x" })],
    ["the network failed", () => new Error("offline")],
  ])("are unknown if %s", async (_, respond) => {
    answer = respond();
    expect(await reader.priceOf(FEED)).toBeNull();
  });
});

describe("formatDollars", () => {
  const ether = 10n ** 18n;
  it.each([
    [0n, "$0.00"],
    [1n, "<$0.01"],
    [ether, "$1,554.91"],
    [ether * 1_000n + 1n, "$1,554,910.00"],
    // 0.005 would be a cent if it were rounded up.
    [3_215_619_681_190n, "<$0.01"],
  ])("shows %s wei as %s", (value, expected) => {
    expect(formatDollars(value, 18, 155_491_000_000n)).toBe(expected);
  });

  it("knows other decimals", () => {
    expect(formatDollars(1_500_000_000n, 9, 6_118_000_000n)).toBe("$91.77");
  });
});
