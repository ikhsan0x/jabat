import { type Address, encodeFunctionData, erc20Abi, namehash, parseUnits, toHex } from "viem";
import { packetToBytes } from "viem/ens";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EthereumReader } from "../src/networks/ethereum.ts";
import { describeNetwork, type Network } from "../src/networks/network.ts";
import {
  type Asset,
  decodeTransfer,
  encodeTransfer,
  parseAddress,
  parseAmount,
  prepareTransfer,
  type TransferWish,
  writeAmount,
} from "../src/transfer.ts";
import { FakeChain } from "./fake-chain.ts";

const me = "0x1111111111111111111111111111111111111111";
const friend = "0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045";
const usdc = "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48";
const other = "0xdAC17F958D2ee523a2206206994597C13D831ec7";
/** Starts with a Cyrillic letter. */
const LOOKALIKE = "\u0430lice.eth";
const GWEI = 10n ** 9n;
const ETHER = 10n ** 18n;

const ether: Asset = { token: null, symbol: "ETH", decimals: 18 };
const token = { address: usdc, symbol: "USDC", name: "USDC", decimals: 6 };
const dollars: Asset = { token, symbol: "USDC", decimals: 6 };

let chain: FakeChain;
let wish: TransferWish;
/** Prepares a transfer that differs from the usual one. */
const prepare = (changes: Partial<TransferWish> = {}) => prepareTransfer({ ...wish, ...changes });

beforeEach(() => {
  chain = new FakeChain();
  chain.balances[me] = 2n * ETHER;
  chain.tokens[usdc.toLowerCase()] = { decimals: 6, balances: { [me]: 1_500_000n } };
  chain.names[toHex(packetToBytes("alice.eth"))] = friend;
  chain.names[toHex(packetToBytes(LOOKALIKE))] = "0x6666666666666666666666666666666666666666";
  vi.stubGlobal("fetch", chain.fetch);
  const network = describeNetwork("eip155:1", { rpcUrl: "https://ethereum.example" });
  wish = {
    network,
    ethereum: new EthereumReader(network),
    from: me,
    asset: ether,
    recipient: friend,
    amount: "0.5",
    tokens: [token, { address: other, symbol: "USDT", name: "Tether", decimals: 6 }],
  };
});
afterEach(() => vi.unstubAllGlobals());

describe("amounts", () => {
  it.each([
    ["1", 1_000_000n],
    ["0.5", 500_000n],
    [".5", 500_000n],
    ["5.", 5_000_000n],
    ["0.000001", 1n],
    [" 12.34 ", 12_340_000n],
    ["00012", 12_000_000n],
    ["123456789012345678901234567890.123456", 123456789012345678901234567890123456n],
  ])("%s is exact", (text, value) => {
    expect(parseAmount(text, dollars)).toBe(value);
    expect(parseUnits(text.trim().replace(/^\./, "0.").replace(/\.$/, ""), 6)).toBe(value);
  });

  it.each(["", ".", "0", "0.000", "-1", "1e3", "0x10", "1.2.3", "1 000", "one", "1.0000001", "∞"])(
    "%j is refused",
    (text) => {
      expect(() => parseAmount(text, dollars)).toThrow(
        expect.objectContaining({ name: "TransferError", field: "amount" }),
      );
    },
  );

  it("come back the same after writing them", () => {
    for (const decimals of [0, 1, 6, 18]) {
      for (const value of [1n, 9n, 10n, 100n, 1_000_001n, 10n ** 18n, 123_456_789n * ETHER + 7n]) {
        const text = writeAmount(value, decimals);
        expect(parseAmount(text, { ...dollars, decimals })).toBe(value);
        expect(text).toMatch(/^(0|[1-9]\d*)(\.\d*[1-9])?$/);
      }
    }
    expect(writeAmount(0n, 6)).toBe("0");
  });
});

describe("addresses", () => {
  it("get their checksum, whatever the case", () => {
    for (const text of [friend, friend.toLowerCase(), `0x${friend.slice(2).toUpperCase()}`]) {
      expect(parseAddress(text)).toBe(friend);
    }
  });

  it.each([
    "",
    "0x",
    "0x12",
    friend.slice(0, -1),
    `${friend}0`,
    friend.replace("d8dA", "d8da"),
    friend.replace("6045", "6046"),
    `0x${"0".repeat(40)}`,
    "0x000000000000000000000000000000000000dEaD",
    "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM",
  ])("%j is refused", (text) => {
    expect(() => parseAddress(text)).toThrow(expect.objectContaining({ field: "recipient" }));
  });
});

it("a token gets the same instruction as from viem, and it can be read again", () => {
  for (const amount of [1n, 1_500_000n, 2n ** 256n - 1n]) {
    const data = encodeTransfer(friend, amount);
    const args = [friend as Address, amount] as const;
    expect(data).toBe(encodeFunctionData({ abi: erc20Abi, functionName: "transfer", args }));
    expect(decodeTransfer(data)).toEqual({ to: friend.toLowerCase(), amount });
  }
  const approve = encodeFunctionData({ abi: erc20Abi, functionName: "approve", args: [me, 1n] });
  for (const data of [approve, "0x", "", encodeTransfer(friend, 1n).slice(0, -2)]) {
    expect(decodeTransfer(data)).toBeNull();
  }
});

describe("prepareTransfer", () => {
  it("prepares exactly what the user typed", async () => {
    expect(await prepare()).toEqual({
      chainId: "eip155:1",
      asset: ether,
      amount: ETHER / 2n,
      to: friend,
      name: null,
      fee: 21_000n * GWEI,
      warnings: [],
      transaction: { from: me, to: friend, value: `0x${(ETHER / 2n).toString(16)}` },
    });
    chain.gas = 50_000n;
    expect(await prepare({ asset: dollars, amount: "1.25" })).toMatchObject({
      amount: 1_250_000n,
      fee: 50_000n * GWEI,
      transaction: { from: me, to: usdc, value: "0x0", data: encodeTransfer(friend, 1_250_000n) },
    });
  });

  it("leaves enough for the fee when everything is sent", async () => {
    const { amount, fee } = await prepare({ amount: "max" });
    expect(fee).toBe(21_000n * GWEI);
    // Wallets made with viem ask for 2.4 times the fee, and prices can rise by an eighth meanwhile.
    expect(2n * ETHER - amount).toBeGreaterThan((fee * 24n * 9n) / 80n);
    expect(amount).toBe(2n * ETHER - 3n * fee);
    // All of a token, because the fee is paid with something else.
    expect((await prepare({ asset: dollars, amount: "max" })).amount).toBe(1_500_000n);
  });

  it("counts what Optimism pays to Ethereum", async () => {
    chain.l1Fee = 77n * GWEI;
    const { amount, fee } = await prepare({ amount: "max" });
    expect(fee).toBe(21_077n * GWEI);
    expect(amount).toBe(2n * ETHER - 3n * fee);
  });

  it("finds the address of a name, each time anew", async () => {
    expect(await prepare({ recipient: "Alice.eth " })).toMatchObject({
      to: friend,
      name: "alice.eth",
    });
    chain.names[toHex(packetToBytes("alice.eth"))] = "0x2222222222222222222222222222222222222222";
    expect((await prepare({ recipient: "alice.eth" })).to).toMatch(/^0x2222/);
    const question = chain.calls.map((call) => JSON.stringify(call.params));
    expect(question.join()).toContain(namehash("alice.eth").slice(2));
  });

  it.each([
    [{ recipient: "bob.eth" }, "No address was found"],
    [{ recipient: LOOKALIKE }, "No address was found"],
    [{ recipient: "alice" }, "Enter an address"],
    [{ recipient: usdc }, "address of a token"],
    [{ recipient: other.toLowerCase() }, "address of a token"],
    [{ recipient: other, asset: dollars }, "address of a token"],
  ])("refuses a bad recipient: %j", async (changes, message) => {
    await expect(prepare(changes)).rejects.toMatchObject({
      field: "recipient",
      message: expect.stringContaining(message),
    });
  });

  it("refuses to send more than there is", async () => {
    await expect(prepare({ amount: "2.1" })).rejects.toMatchObject({
      field: "amount",
      message: "You have only 2 ETH.",
    });
    await expect(prepare({ asset: dollars, amount: "1.500001" })).rejects.toMatchObject({
      field: "amount",
      message: "You have only 1.5 USDC.",
    });
    // It is all there, but then nothing is left for the fee.
    await expect(prepare({ amount: "2" })).rejects.toThrow("for the fee");
    chain.balances[me] = 21_000n * GWEI;
    await expect(prepare({ amount: "max" })).rejects.toThrow("for the fee");
    await expect(prepare({ asset: dollars, amount: "1" })).resolves.toBeDefined();
    chain.balances[me] = 20_999n * GWEI;
    await expect(prepare({ asset: dollars, amount: "1" })).rejects.toThrow("for the fee");
  });

  it("refuses when the app is wrong about the decimals of a token", async () => {
    const wrong = { ...token, decimals: 18 };
    await expect(
      prepare({ asset: { token: wrong, symbol: "USDC", decimals: 18 }, amount: "0.000000000001" }),
    ).rejects.toThrow("wrong information about USDC");
  });

  it("refuses what the network would refuse", async () => {
    chain.refusesTransfers = true;
    await expect(prepare()).rejects.toThrow("Ethereum would refuse this transfer");
    await expect(prepare({ asset: dollars, amount: "1" })).rejects.toThrow("would refuse");
    chain.refusesTransfers = false;
    const contract = chain.tokens[usdc.toLowerCase()];
    if (!contract) throw new Error("There is no token");
    // Says no, instead of failing.
    contract.answer = `0x${"0".repeat(64)}`;
    await expect(prepare({ asset: dollars, amount: "1" })).rejects.toThrow("would refuse");
    // Says nothing, like Tether.
    contract.answer = "0x";
    await expect(prepare({ asset: dollars, amount: "1" })).resolves.toBeDefined();
  });

  it("says so when the network cannot be reached", async () => {
    chain.isDown = true;
    await expect(prepare()).rejects.toThrow("Ethereum could not be reached");
    await expect(prepare({ recipient: "alice.eth" })).rejects.toThrow("could not be looked up");
  });

  it("warns about what may be a mistake", async () => {
    expect((await prepare({ recipient: me })).warnings).toEqual(["This is your own address."]);
    chain.codes[friend.toLowerCase()] = "0x6080";
    expect((await prepare()).warnings).toEqual([expect.stringContaining("This is a contract")]);
    // Such an account still has its own key.
    chain.codes[friend.toLowerCase()] = `0xef0100${"11".repeat(20)}`;
    expect((await prepare()).warnings).toEqual([]);
  });

  it("warns if the name belongs to a contract that is not on this network", async () => {
    const optimism = new FakeChain();
    optimism.balances[me] = ETHER;
    chain.codes[friend.toLowerCase()] = "0x6080";
    vi.stubGlobal("fetch", (url: string, init: RequestInit) =>
      (url.includes("optimism") ? optimism : chain).fetch(url, init),
    );
    const network = describeNetwork("eip155:10", { rpcUrl: "https://optimism.example" });
    expect((await prepare({ network, recipient: "alice.eth" })).warnings).toEqual([
      expect.stringContaining("contract on Ethereum, which may not exist on OP Mainnet"),
    ]);
    expect((await prepare({ network })).warnings).toEqual([]);
  });

  it("needs Ethereum for names, but not for addresses", async () => {
    const ethereum = new EthereumReader(describeNetwork("eip155:1"));
    await expect(prepare({ ethereum, recipient: "alice.eth" })).rejects.toThrow(
      "Names do not work",
    );
    await expect(prepare({ ethereum })).resolves.toBeDefined();
  });
});

describe("on Kisinode", () => {
  /** What the wallet of Kisinode shows for the address below. */
  const friendText = "kisi7s5X814zEANY2QViXHLhMQWaF4ZcQnrz9";
  const friendThere = "0x4B49534900000000000000000000000000000005";
  const kisi: Asset = { token: null, symbol: "KISI", decimals: 18 };
  let network: Network;
  const prepareThere = (recipient: string) => prepare({ network, asset: kisi, recipient });

  beforeEach(() => {
    network = describeNetwork("eip155:5474", { rpcUrl: "https://kisinode.example" });
    // A plain transfer at the lowest price, most of which is the signature.
    chain.gas = 782_700n;
    chain.gasPrice = GWEI;
  });

  it("knows its addresses and its names", async () => {
    chain.kisinodeNames.budi = friend;
    await expect(prepareThere(friendText)).resolves.toMatchObject({
      to: friendThere,
      name: null,
      fee: 782_700n * GWEI,
      warnings: [],
    });
    await expect(prepareThere("Budi.kisi")).resolves.toMatchObject({
      to: friend,
      name: "budi.kisi",
      warnings: [],
    });
  });

  it.each([
    [friendText.replace("z9", "z8"), "There is a mistake in this address"],
    [friendText.toLowerCase(), "There is a mistake in this address"],
    ["nobody.kisi", "No address was found"],
    ["-x.kisi", "No address was found"],
    // The Kelvin sign turns into a plain letter in lower case.
    ["bu\u212ai.kisi", "No address was found"],
    ["kisi1111111111111111111111111114nidxc", "Nobody owns this address"],
  ])("refuses %s", async (recipient, message) => {
    await expect(prepareThere(recipient)).rejects.toMatchObject({
      field: "recipient",
      message: expect.stringContaining(message),
    });
  });

  it("does not send to the owner of an ENS name, who has no account there", async () => {
    await expect(prepareThere("alice.eth")).rejects.toMatchObject({
      field: "recipient",
      message: expect.stringContaining("does not exist on Kisinode"),
    });
    expect(chain.calls).toEqual([]);
  });

  it("warns about an address that may be from an Ethereum wallet", async () => {
    const { warnings } = await prepareThere(friend);
    expect(warnings).toEqual([expect.stringContaining("Ethereum wallet")]);
    chain.counts[friend.toLowerCase()] = 1;
    await expect(prepareThere(friend)).resolves.toMatchObject({ warnings: [] });
    chain.counts[friend.toLowerCase()] = 0;
    chain.balances[friend.toLowerCase()] = 1n;
    await expect(prepareThere(friend)).resolves.toMatchObject({ warnings: [] });
  });
});
