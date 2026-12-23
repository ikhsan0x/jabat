import { encodeAddress, readNumbers } from "../networks/abi.ts";
import type { Network } from "../networks/network.ts";
import { callContracts, fetchSolanaTokens } from "../networks/rpc.ts";
import { lists } from "./lists.ts";

/** A token of the app, or one that Jabat should know better. */
export interface TokenConfig {
  readonly address: string;
  readonly symbol: string;
  readonly name?: string;
  /** Has to match the contract: it decides how much is sent. Jabat compares them before it does. */
  readonly decimals: number;
  /** The Chainlink feed on Ethereum that knows the price in dollars. */
  readonly usdFeed?: string;
  readonly icon?: string;
}

export interface Token extends TokenConfig {
  readonly name: string;
}

/** What an account has of a token, in the smallest unit. */
export interface Holding {
  readonly token: Token;
  readonly value: bigint;
}

type ListedToken = readonly [
  address: string,
  symbol: string,
  name: string,
  decimals: number,
  usdFeed?: string,
];

/** `balanceOf(address)` */
const BALANCE_OF = "0x70a08231";

/** Returns the tokens of the app on the network, and then the well-known ones. */
export async function listTokens(network: Network): Promise<readonly Token[]> {
  const own = network.tokens.map((token) => ({ ...token, name: token.name ?? token.symbol }));
  const load = network.hasKnownTokens ? lists[network.chainId] : undefined;
  if (!load) return own;
  const { default: list } = (await load()) as { default: readonly ListedToken[] };
  const taken = new Set(own.map(({ address }) => idOf(address)));
  const known = list
    .filter(([address]) => !taken.has(idOf(address)))
    .map(
      ([address, symbol, name, decimals, usdFeed]): Token => ({
        address,
        symbol,
        name,
        decimals,
        ...(usdFeed && { usdFeed }),
      }),
    );
  return [...own, ...known];
}

export async function findToken(network: Network, address: string): Promise<Token | null> {
  const tokens = await listTokens(network);
  return tokens.find((token) => idOf(token.address) === idOf(address)) ?? null;
}

/** Returns those of the tokens that the account has something of, in the same order. */
export async function fetchHoldings(
  network: Network,
  account: string,
  tokens: readonly Token[],
): Promise<readonly Holding[]> {
  if (tokens.length === 0) return [];
  const values = network.chainId.startsWith("solana:")
    ? await fetchSolanaTokens(network, account).then((total) =>
        tokens.map(({ address }) => total.get(address)),
      )
    : await callContracts(
        network,
        tokens.map(({ address }) => ({ to: address, data: BALANCE_OF + encodeAddress(account) })),
      ).then((answers) => answers.map((answer) => readNumbers(answer ?? "")[0]));
  return tokens.flatMap((token, index) => {
    const value = values[index] ?? 0n;
    return value > 0n ? [{ token, value }] : [];
  });
}

/** Ethereum addresses can differ in their capitals. Those of Solana cannot. */
function idOf(address: string): string {
  return address.startsWith("0x") ? address.toLowerCase() : address;
}
