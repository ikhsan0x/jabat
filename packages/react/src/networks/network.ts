import { formatKisinodeAddress, KISINODE_CHAIN_ID } from "@jabat/core";
import type { TokenConfig } from "../tokens/tokens.ts";

/** What the user sees of a network, and how to ask it for a balance. */
export interface Network {
  /** CAIP-2 id. */
  readonly chainId: string;
  readonly name: string;
  /** The currency that pays for transactions. */
  readonly symbol: string;
  readonly decimals: number;
  /** A website that shows accounts and transactions, or `null` if none is known. */
  readonly explorerUrl: string | null;
  /** A JSON-RPC endpoint. Without one, there is no balance. */
  readonly rpcUrl: string | null;
  /**
   * The Chainlink feed on Ethereum that knows the price of the currency in dollars. Without one, and
   * on test networks, no value is shown.
   */
  readonly usdFeed: string | null;
  readonly isTestnet: boolean;
  /** An image. Without one, the first letter of the name is shown. */
  readonly icon: string | null;
  /** The tokens of the app itself. They come first in the list of the user. */
  readonly tokens: readonly TokenConfig[];
  /** Whether to look for the popular tokens that Jabat knows as well. */
  readonly hasKnownTokens: boolean;
}

/** Changes what Jabat knows about a network, or describes one that it does not know. */
export type NetworkConfig = Partial<Omit<Network, "chainId">>;

type KnownNetwork = readonly [name: string, symbol: string, explorerUrl: string];

const KNOWN: Readonly<Record<string, KnownNetwork>> = {
  "eip155:1": ["Ethereum", "ETH", "https://etherscan.io"],
  "eip155:10": ["OP Mainnet", "ETH", "https://optimistic.etherscan.io"],
  "eip155:56": ["BNB Smart Chain", "BNB", "https://bscscan.com"],
  "eip155:100": ["Gnosis", "XDAI", "https://gnosisscan.io"],
  "eip155:130": ["Unichain", "ETH", "https://uniscan.xyz"],
  "eip155:137": ["Polygon", "POL", "https://polygonscan.com"],
  "eip155:143": ["Monad", "MON", "https://monadscan.com"],
  "eip155:146": ["Sonic", "S", "https://sonicscan.org"],
  "eip155:324": ["ZKsync Era", "ETH", "https://explorer.zksync.io"],
  "eip155:480": ["World Chain", "ETH", "https://worldscan.org"],
  "eip155:999": ["HyperEVM", "HYPE", "https://hyperevmscan.io"],
  "eip155:1868": ["Soneium", "ETH", "https://soneium.blockscout.com"],
  "eip155:2020": ["Ronin", "RON", "https://app.roninchain.com"],
  "eip155:2741": ["Abstract", "ETH", "https://abscan.org"],
  "eip155:5000": ["Mantle", "MNT", "https://mantlescan.xyz"],
  "eip155:8453": ["Base", "ETH", "https://basescan.org"],
  "eip155:42161": ["Arbitrum One", "ETH", "https://arbiscan.io"],
  "eip155:42220": ["Celo", "CELO", "https://celoscan.io"],
  "eip155:43114": ["Avalanche", "AVAX", "https://snowtrace.io"],
  "eip155:57073": ["Ink", "ETH", "https://explorer.inkonchain.com"],
  "eip155:59144": ["Linea", "ETH", "https://lineascan.build"],
  "eip155:80094": ["Berachain", "BERA", "https://berascan.com"],
  "eip155:534352": ["Scroll", "ETH", "https://scrollscan.com"],
  "solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp": ["Solana", "SOL", "https://solscan.io"],
};

const KNOWN_TESTNETS: Readonly<Record<string, KnownNetwork>> = {
  [KISINODE_CHAIN_ID]: ["Kisinode", "KISI", "https://kisiscan.kevincode.space"],
  "eip155:84532": ["Base Sepolia", "ETH", "https://sepolia.basescan.org"],
  "eip155:421614": ["Arbitrum Sepolia", "ETH", "https://sepolia.arbiscan.io"],
  "eip155:11155111": ["Sepolia", "ETH", "https://sepolia.etherscan.io"],
  "eip155:11155420": ["OP Sepolia", "ETH", "https://optimism-sepolia.blockscout.com"],
  "solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1": [
    "Solana Devnet",
    "SOL",
    "https://solscan.io/?cluster=devnet",
  ],
};

/** By symbol. For the known networks only, because anyone can call their currency ETH. */
const USD_FEEDS: Readonly<Record<string, string>> = {
  AVAX: "0xFF3EEb22B5E3dE6e705b44749C2559d704923FD7",
  BNB: "0x14e613AC84a31f709eadbdF89C6CC390fDc9540A",
  ETH: "0x5f4eC3Df9cbd43714FE2740f5E3616155c5b8419",
  POL: "0x7bAC85A8a13A4BcD8abb3eB7d6b4d632c5a57676",
  SOL: "0x4ffC43a60e009B551865A93d232E33Fce9f01507",
  XDAI: "0xAed0c38402a5d19df6E4c03F4E2DceD6e29c1ee9",
};

/** Returns everything that is known about a network. The app's own words count first. */
export function describeNetwork(chainId: string, config: NetworkConfig = {}): Network {
  const [name, symbol, explorerUrl] = KNOWN[chainId] ?? KNOWN_TESTNETS[chainId] ?? [];
  const [namespace, reference = ""] = chainId.split(":");
  return {
    chainId,
    name: name ?? `Network ${reference}`,
    symbol: symbol ?? "",
    decimals: namespace === "solana" ? 9 : 18,
    explorerUrl: explorerUrl ?? null,
    rpcUrl: null,
    usdFeed: (chainId in KNOWN && USD_FEEDS[symbol ?? ""]) || null,
    isTestnet: chainId in KNOWN_TESTNETS,
    icon: null,
    tokens: [],
    hasKnownTokens: true,
    ...config,
  };
}

/** Returns an address the way that users of the network know it, for reading and for copying. */
export function showAddress(chainId: string | null, address: string): string {
  return chainId === KISINODE_CHAIN_ID ? formatKisinodeAddress(address) : address;
}

/** Returns the page of an account or a transaction in the network's explorer. */
export function explorerLink(
  { chainId, explorerUrl }: Network,
  kind: "account" | "transaction",
  id: string,
): string | null {
  if (!explorerUrl) return null;
  const isSolana = chainId.startsWith("solana:");
  const account = isSolana ? "account" : "address";
  const url = new URL(explorerUrl);
  const base = url.pathname.replace(/\/$/, "");
  const [page, shown] =
    kind === "account" ? [account, showAddress(chainId, id)] : (["tx", id] as const);
  url.pathname = `${base}/${page}/${encodeURIComponent(shown)}`;
  return url.href;
}

/** Shortens an amount for display. Never shows more than there is. */
export function formatAmount(value: bigint, decimals: number, digits = 4): string {
  const unit = 10n ** BigInt(decimals);
  const whole = (value / unit).toLocaleString("en-US");
  const fraction = (value % unit).toString().padStart(decimals, "0").slice(0, digits);
  if (value > 0n && whole === "0" && /^0*$/.test(fraction)) {
    return `<0.${"1".padStart(digits, "0")}`;
  }
  const shown = fraction.replace(/0+$/, "");
  return shown ? `${whole}.${shown}` : whole;
}
