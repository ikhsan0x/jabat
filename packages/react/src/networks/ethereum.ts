import type { Network } from "./network.ts";
import { callContract } from "./rpc.ts";

/** The Universal Resolver of ENS, which its DAO keeps up to date behind this address. */
const ENS_RESOLVER = "0xeeeeeeee14d718c2b47d9923deab1335e144eeee";
/** `reverse(bytes,uint256)`, which only returns a name that also points back to the address. */
const REVERSE = "0x5d78a217";
/** The coin type of Ethereum, as SLIP-44 numbers it. */
const ETHER_COIN_TYPE = 60;

/** `latestRoundData()` of a Chainlink price feed. */
const LATEST_ROUND_DATA = "0xfeaf968c";
/** Every price feed in dollars has as many. */
const PRICE_DECIMALS = 8;
/** Feeds are renewed once a day at the latest. One that is older has stopped. */
const MAX_PRICE_AGE_MS = 26 * 60 * 60_000;
const PRICE_REFRESH_MS = 60_000;

const WORD = 64;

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

  /** Returns what one unit of a currency costs in dollars, with eight decimals. */
  async priceOf(feed: string): Promise<bigint | null> {
    if (!this.#ethereum.rpcUrl) return null;
    let known = this.#prices.get(feed);
    if (!known || Date.now() - known.at > PRICE_REFRESH_MS) {
      known = { at: Date.now(), price: fetchPrice(this.#ethereum, feed).catch(() => null) };
      this.#prices.set(feed, known);
    }
    return known.price;
  }
}

async function fetchName(ethereum: Network, address: string): Promise<string | null> {
  const words = [2 * 32, ETHER_COIN_TYPE, 20].map(toWord).join("");
  const data = REVERSE + words + address.slice(2).toLowerCase().padEnd(WORD, "0");
  const name = readText(await callContract(ethereum, ENS_RESOLVER, data));
  // A name can contain almost anything, such as characters that turn the text around it.
  return name && !/[\s\p{Cc}\p{Bidi_Control}]/u.test(name) ? name : null;
}

async function fetchPrice(ethereum: Network, feed: string): Promise<bigint | null> {
  const answer = await callContract(ethereum, feed, LATEST_ROUND_DATA);
  const [, price = 0n, , updatedAt = 0n] = (answer.match(/.{64}/g) ?? []).map((word) =>
    BigInt.asIntN(256, BigInt(`0x${word}`)),
  );
  const isFresh = Date.now() - Number(updatedAt) * 1000 < MAX_PRICE_AGE_MS;
  return price > 0n && isFresh ? price : null;
}

/** Returns an amount in dollars, never rounded up. */
export function formatDollars(value: bigint, decimals: number, price: bigint): string {
  const cents = (value * price) / 10n ** BigInt(decimals + PRICE_DECIMALS - 2);
  if (value > 0n && cents === 0n) return "<$0.01";
  const [dollars, rest] = [cents / 100n, cents % 100n];
  return `$${dollars.toLocaleString("en-US")}.${rest.toString().padStart(2, "0")}`;
}

function toWord(value: number): string {
  return value.toString(16).padStart(WORD, "0");
}

/** Decodes the first result of a call, if that is a string. */
function readText(answer: string): string {
  const numberAt = (position: number): number =>
    Number(`0x${answer.slice(position, position + WORD)}`);
  const start = numberAt(0) * 2;
  const end = start + WORD + numberAt(start) * 2;
  const bytes = (answer.slice(start + WORD, end).match(/../g) ?? []).map((byte) =>
    Number.parseInt(byte, 16),
  );
  return new TextDecoder().decode(new Uint8Array(bytes));
}
