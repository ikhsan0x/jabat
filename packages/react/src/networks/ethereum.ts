import { keccak_256 } from "@noble/hashes/sha3.js";
import { bytesToHex, concatBytes, utf8ToBytes } from "@noble/hashes/utils.js";
import { encodeBytes, encodeNumber, readBytes, readNumbers, toText } from "./abi.ts";
import type { Network } from "./network.ts";
import { callContract, callContracts, isContract, RefusedError } from "./rpc.ts";

/** The Universal Resolver of ENS, which its DAO keeps up to date behind this address. */
const ENS_RESOLVER = "0xeeeeeeee14d718c2b47d9923deab1335e144eeee";
/** `reverse(bytes,uint256)`, which only returns a name that also points back to the address. */
const REVERSE = "0x5d78a217";
/** `resolve(bytes,bytes)`, which asks the resolver of a name. */
const RESOLVE = "0x9061b923";
/** `addr(bytes32)` of a resolver, without `0x`. */
const ADDRESS_OF_NODE = "3b3b57de";
/** The coin type of Ethereum, as SLIP-44 numbers it. */
const ETHER_COIN_TYPE = 60;

/** `latestRoundData()` of a Chainlink price feed. */
const LATEST_ROUND_DATA = "0xfeaf968c";
/** Every price feed in dollars has as many. */
const PRICE_DECIMALS = 8;
/** Feeds are renewed once a day at the latest. One that is older has stopped. */
const MAX_PRICE_AGE_MS = 26 * 60 * 60_000;
const PRICE_REFRESH_MS = 60_000;

/**
 * Names in plain letters, which look the same to everyone. ENS allows more, but needs large tables
 * to tell which characters are equal.
 */
const PLAIN_NAME = /^(?:_*[a-z0-9](?:-?[a-z0-9])*\.)+[a-z]{2,}$/;

/**
 * Looks things up on Ethereum that also matter on other networks: names and prices.
 *
 * Remembers the answers. Returns `null` for what does not exist, and if there is no RPC URL.
 */
export class EthereumReader {
  readonly #ethereum: Network;
  readonly #names = new Map<string, Promise<string | null>>();
  readonly #prices = new Map<
    string,
    { readonly at: number; readonly price: Promise<bigint | null> }
  >();

  constructor(ethereum: Network) {
    this.#ethereum = ethereum;
  }

  /** Whether there is an RPC URL to ask. */
  get isAvailable(): boolean {
    return this.#ethereum.rpcUrl !== null;
  }

  async isContract(address: string): Promise<boolean> {
    return this.isAvailable && isContract(this.#ethereum, address);
  }

  /** Returns the ENS name that the owner of the address chose for it. */
  async nameOf(address: string): Promise<string | null> {
    if (!this.#ethereum.rpcUrl || !/^0x[0-9a-f]{40}$/i.test(address)) return null;
    let name = this.#names.get(address);
    if (!name) {
      name = fetchName(this.#ethereum, address).catch(() => {
        // The network failed, or the name does not point back to the address. Ask again next time.
        this.#names.delete(address);
        return null;
      });
      this.#names.set(address, name);
    }
    return name;
  }

  /**
   * Returns the address that a name stands for right now, or `null` if there is none. Rejects if
   * Ethereum cannot be asked.
   */
  async addressOf(name: string): Promise<string | null> {
    const plain = name.toLowerCase();
    if (plain.length > 255 || !PLAIN_NAME.test(plain)) return null;
    const labels = plain.split(".").map(utf8ToBytes);
    let node: Uint8Array = new Uint8Array(32);
    for (const label of [...labels].reverse())
      node = keccak_256(concatBytes(node, keccak_256(label)));
    const encoded = labels.flatMap((label) => [Uint8Array.of(label.length), label]);
    const nameBytes = encodeBytes(bytesToHex(concatBytes(...encoded, Uint8Array.of(0))));
    const question = encodeBytes(ADDRESS_OF_NODE + bytesToHex(node));
    const pointers = encodeNumber(2 * 32) + encodeNumber(2 * 32 + nameBytes.length / 2);
    try {
      const data = RESOLVE + pointers + nameBytes + question;
      const answer = readBytes(await callContract(this.#ethereum, ENS_RESOLVER, data));
      const address = `0x${answer.slice(-40)}`;
      return answer.length === 64 && !/^0x0*$/.test(address) ? address : null;
    } catch (error) {
      // The name does not exist, or it is kept elsewhere.
      if (error instanceof RefusedError) return null;
      throw error;
    }
  }

  /** Returns what one unit of a currency costs in dollars, with eight decimals. */
  async priceOf(feed: string): Promise<bigint | null> {
    return (await this.pricesOf([feed])).get(feed) ?? null;
  }

  /** Does the same for many feeds at once. Leaves out those without a price. */
  async pricesOf(feeds: readonly string[]): Promise<ReadonlyMap<string, bigint>> {
    const prices = new Map<string, bigint>();
    if (!this.#ethereum.rpcUrl) return prices;
    const now = Date.now();
    const missing = [...new Set(feeds)].filter((feed) => {
      const known = this.#prices.get(feed);
      return !known || now - known.at > PRICE_REFRESH_MS;
    });
    const answers = callContracts(
      this.#ethereum,
      missing.map((to) => ({ to, data: LATEST_ROUND_DATA })),
    ).catch(() => []);
    missing.forEach((feed, index) => {
      const price = answers.then((all) => readPrice(all[index] ?? ""));
      this.#prices.set(feed, { at: now, price });
    });
    for (const feed of feeds) {
      const price = await this.#prices.get(feed)?.price;
      if (price) prices.set(feed, price);
    }
    return prices;
  }
}

async function fetchName(ethereum: Network, address: string): Promise<string | null> {
  const pointers = encodeNumber(2 * 32) + encodeNumber(ETHER_COIN_TYPE);
  const data = REVERSE + pointers + encodeBytes(address.slice(2).toLowerCase());
  const name = toText(readBytes(await callContract(ethereum, ENS_RESOLVER, data)));
  // A name can contain almost anything, such as characters that turn the text around it.
  return name && !/[\s\p{Cc}\p{Bidi_Control}]/u.test(name) ? name : null;
}

function readPrice(answer: string): bigint | null {
  const [, price = 0n, , updatedAt = 0n] = readNumbers(answer);
  const isFresh = Date.now() - Number(updatedAt) * 1000 < MAX_PRICE_AGE_MS;
  // The price is a signed number, so half of all numbers stand for a negative one.
  return price > 0n && price < 2n ** 255n && isFresh ? price : null;
}

/** Returns what an amount is worth in cents, never rounded up. */
export function valueInCents(value: bigint, decimals: number, price: bigint): bigint {
  return (value * price) / 10n ** BigInt(decimals + PRICE_DECIMALS - 2);
}

/** Returns an amount in dollars, never rounded up. */
export function formatDollars(value: bigint, decimals: number, price: bigint): string {
  const cents = valueInCents(value, decimals, price);
  return value > 0n && cents === 0n ? "<$0.01" : formatCents(cents);
}

export function formatCents(cents: bigint): string {
  const [dollars, rest] = [cents / 100n, cents % 100n];
  return `$${dollars.toLocaleString("en-US")}.${rest.toString().padStart(2, "0")}`;
}
