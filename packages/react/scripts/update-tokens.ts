/**
 * Writes the lists of known tokens in `src/tokens/lists`, and their icons. Run it from time to time:
 *
 *   node packages/react/scripts/update-tokens.ts
 *
 * The addresses come from Web3 Icons, and from the issuers of a few important ones. Each is then
 * looked up on its network, which also knows the decimals. What does not match is left out. The prices
 * are those of Chainlink, if DefiLlama agrees with them: two tokens can have the same symbol.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type Address,
  createPublicClient,
  erc20Abi,
  getAddress,
  http,
  isAddress,
  parseAbi,
} from "viem";

const SOURCES = ["@web3icons/common@0.11.57", "@web3icons/core@4.0.62"];
const PRICES = "https://reference-data-directory.vercel.app/feeds-mainnet.json";
const OTHER_PRICES = "https://coins.llama.fi/prices/current/";
/** How far the two prices of a token may be apart. */
const MAX_DIFFERENCE = 0.05;
/** Less popular tokens are left out, to keep the lists short. */
const MAX_RANK = 1000;
/** The tokens that people are most likely to have. All others show their first letter. */
const WITH_ICON =
  "AAVE ARB AVAX BAT BNB CAKE CBBTC COMP DAI ENS ETH EURC EURE FDUSD FET GHO GNO GRT LDO LINK " +
  "LUSD MANA MKR MNT OP PAXG POL PYTH PYUSD RAY RNDR RPL SAND SHIB SNX SUSHI TBTC TUSD UNI USDC USDE " +
  "USDT WBTC YFI";
const MULTICALL = "0xcA11bde05977b3631167028862bE2a173976CA11";

const SOLANA = "solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp";

const output = join(import.meta.dirname, "../src/tokens");

interface Source {
  /** CAIP-2 id. */
  readonly chainId: string;
  /** What Web3 Icons calls the network. */
  readonly name: string;
  /** What DefiLlama calls it. */
  readonly llama: string;
  readonly rpcUrl: string;
  readonly multicall?: Address;
}

const publicnode = (name: string): string => `https://${name}.publicnode.com`;

const networks: readonly Source[] = [
  { chainId: "eip155:1", name: "ethereum", llama: "ethereum", rpcUrl: publicnode("ethereum-rpc") },
  {
    chainId: "eip155:10",
    name: "optimistic-ethereum",
    llama: "optimism",
    rpcUrl: publicnode("optimism-rpc"),
  },
  {
    chainId: "eip155:56",
    name: "binance-smart-chain",
    llama: "bsc",
    rpcUrl: publicnode("bsc-rpc"),
  },
  { chainId: "eip155:100", name: "xdai", llama: "xdai", rpcUrl: publicnode("gnosis-rpc") },
  {
    chainId: "eip155:130",
    name: "unichain",
    llama: "unichain",
    rpcUrl: publicnode("unichain-rpc"),
  },
  {
    chainId: "eip155:137",
    name: "polygon-pos",
    llama: "polygon",
    rpcUrl: publicnode("polygon-bor-rpc"),
  },
  {
    chainId: "eip155:324",
    name: "zksync",
    llama: "era",
    rpcUrl: "https://mainnet.era.zksync.io",
    multicall: "0xF9cda624FBC7e059355ce98a31693d299FACd963",
  },
  {
    chainId: "eip155:480",
    name: "world-chain",
    llama: "wc",
    rpcUrl: "https://worldchain-mainnet.g.alchemy.com/public",
  },
  { chainId: "eip155:5000", name: "mantle", llama: "mantle", rpcUrl: publicnode("mantle-rpc") },
  { chainId: "eip155:8453", name: "base", llama: "base", rpcUrl: publicnode("base-rpc") },
  {
    chainId: "eip155:42161",
    name: "arbitrum-one",
    llama: "arbitrum",
    rpcUrl: publicnode("arbitrum-one-rpc"),
  },
  { chainId: "eip155:42220", name: "celo", llama: "celo", rpcUrl: publicnode("celo-rpc") },
  {
    chainId: "eip155:43114",
    name: "avalanche",
    llama: "avax",
    rpcUrl: publicnode("avalanche-c-chain-rpc"),
  },
  { chainId: "eip155:57073", name: "ink", llama: "ink", rpcUrl: publicnode("ink-rpc") },
  { chainId: "eip155:59144", name: "linea", llama: "linea", rpcUrl: publicnode("linea-rpc") },
  { chainId: "eip155:534352", name: "scroll", llama: "scroll", rpcUrl: publicnode("scroll-rpc") },
  {
    chainId: "eip155:11155111",
    name: "sepolia",
    llama: "",
    rpcUrl: publicnode("ethereum-sepolia-rpc"),
  },
];

/** Important tokens that Web3 Icons lacks, or knows only in an older version. */
const extras: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  "eip155:1": {
    WETH: "0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2",
  },
  "eip155:10": {
    USDC: "0x0b2C639c533813f4Aa9D7837CAf62653d097Ff85",
    USDT: "0x94b008aA00579c1307B0EF2c499aD98a8ce58e58",
    WETH: "0x4200000000000000000000000000000000000006",
    OP: "0x4200000000000000000000000000000000000042",
  },
  "eip155:56": {
    USDT: "0x55d398326f99059fF775485246999027B3197955",
    USDC: "0x8AC76a51cc950d9822D68b83fE1Ad97B32Cd580d",
    WBNB: "0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c",
  },
  "eip155:100": {
    USDC: "0x2a22f9c3b484c3629090FeED35F17Ff8F88f76F0",
    WETH: "0x6A023CCd1ff6F2045C3309768eAd9E68F978f6e1",
  },
  "eip155:130": {
    USDC: "0x078D782b760474a361dDA0AF3839290b0EF57AD6",
    USDT: "0x9151434b16b9763660705744891fA906F660EcC5",
    WETH: "0x4200000000000000000000000000000000000006",
  },
  "eip155:137": {
    USDC: "0x3c499c542cEF5E3811e1192ce70d8cC03d5c3359",
    USDT: "0xc2132D05D31c914a87C6611C10748AEb04B58e8F",
    WPOL: "0x0d500B1d8E8eF31E21C99d1Db9A6444d3ADf1270",
  },
  "eip155:324": {
    USDC: "0x1d17CBcF0D6D143135aE902365D2E5e2A16538D4",
    USDT: "0x493257fD37EDB34451f62EDf8D2a0C418852bA4C",
    WETH: "0x5AEa5775959fBC2557Cc8789bC1bf90A239D9a91",
  },
  "eip155:480": {
    USDC: "0x79A02482A880bCe3F13E09da970dC34dB4cD24D1",
    WLD: "0x2cFc85d8E48F8EAB294be644d9E25C3030863003",
    WETH: "0x4200000000000000000000000000000000000006",
  },
  "eip155:5000": {
    USDC: "0x09Bc4E0D864854c6aFB6eB9A9cdF58aC190D0dF9",
    USDT: "0x201EBa5CC46D216Ce6DC03F6a759e8E766e956aE",
    WETH: "0xdEAddEaDdeadDEadDEADDEAddEADDEAddead1111",
  },
  "eip155:8453": {
    USDC: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
    USDT: "0xfde4C96c8593536E31F229EA8f37b2ADa2699bb2",
    WETH: "0x4200000000000000000000000000000000000006",
  },
  "eip155:42161": {
    USDC: "0xaf88d065e77c8cC2239327C5EDb3A432268e5831",
    USDT: "0xFd086bC7CD5C481DCC9C85ebE478A1C0b69FCbb9",
    WETH: "0x82aF49447D8a07e3bd95BD0d56f35241523fBab1",
    ARB: "0x912CE59144191C1204E64559FE8253a0e49E6548",
  },
  "eip155:42220": {
    USDC: "0xcebA9300f2b948710d2653dD7B07f33A8B32118C",
    USDT: "0x48065fbBE25f71C9282ddf5e1cD6D6A887483D5e",
    USDm: "0x765DE816845861e75A25fCA122bb6898B8B1282a",
  },
  "eip155:43114": {
    USDC: "0xB97EF9Ef8734C71904D8002F8b6Bc66Dd9c48a6E",
    USDT: "0x9702230A8Ea53601f5cD2dc00fDBc13d4dF4A8c7",
    WAVAX: "0xB31f66AA3C1e785363F0875A1B74E27b85FD66c7",
  },
  "eip155:57073": {
    USDC: "0x2D270e6886d130D724215A266106e6832161EAEd",
    USDT: "0x0200C29006150606B650577BBE7B6248F58470c1",
    WETH: "0x4200000000000000000000000000000000000006",
  },
  "eip155:59144": {
    USDC: "0x176211869cA2b568f2A7D4EE941E073a821EE1ff",
    USDT: "0xA219439258ca9da29E9Cc4cE5596924745e12B93",
    WETH: "0xe5D7C2a44FfDDf6b295A15c148167daaAf5Cf34f",
  },
  "eip155:534352": {
    USDC: "0x06eFdBFf2a14a7c8E15944D1F4A48F9F95F663A4",
    USDT: "0xf55BEC9cafDbE8730f096Aa55dad6D22d44099Df",
    WETH: "0x5300000000000000000000000000000000000004",
  },
  "eip155:11155111": {
    USDC: "0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238",
    EURC: "0x08210F9170F89Ab7658F0B5E3fF39b0E03C594D4",
    LINK: "0x779877A7B0D9E8603169DdbD7836e478b4624789",
    WETH: "0xfFf9976782d46CC05630D1f6eBAb18b2324d6B14",
  },
};

/** The network's own currency, which some networks also show as a token. It must not count twice. */
const ownCurrencies: ReadonlySet<string> = new Set([
  "0x0000000000000000000000000000000000001010",
  "0x000000000000000000000000000000000000800a",
  "0x471ece3750da237f93b8e339c536989b8978a438",
  "0xdeaddeaddeaddeaddeaddeaddeaddeaddead0000",
]);

/** Tokens that can be exchanged for something with a price of its own. */
const sameAs: Readonly<Record<string, string>> = {
  WAVAX: "AVAX",
  WBNB: "BNB",
  WBTC: "BTC",
  WETH: "ETH",
  WPOL: "POL",
};

interface Entry {
  readonly symbol: string;
  readonly name: string;
  readonly marketCapRank?: number;
  readonly addresses: Readonly<Record<string, string>>;
  readonly variants: readonly string[];
  readonly filePath: string;
}

const temporary = mkdtempSync(join(tmpdir(), "jabat-tokens-"));
try {
  execFileSync("npm", [
    "install",
    "--prefix",
    temporary,
    "--ignore-scripts",
    "--no-audit",
    ...SOURCES,
  ]);
  const modules = join(temporary, "node_modules/@web3icons");
  const { tokens }: { tokens: readonly Entry[] } = await import(
    join(modules, "common/dist/metadata/tokens.js")
  );
  const popular = tokens
    .filter(({ marketCapRank }) => (marketCapRank ?? Number.POSITIVE_INFINITY) <= MAX_RANK)
    .sort((one, other) => (one.marketCapRank ?? 0) - (other.marketCapRank ?? 0));
  const prices = await fetchPrices();

  rmSync(join(output, "lists"), { recursive: true, force: true });
  mkdirSync(join(output, "lists"), { recursive: true });
  const found = new Set<string>();
  for (const network of networks) {
    const list = await verify(network, popular, prices);
    for (const [, symbol] of list) found.add(symbol);
    writeList(network.chainId, list);
  }
  const solana = await verifySolana(popular, prices);
  for (const [, symbol] of solana) found.add(symbol);
  writeList(SOLANA, solana);
  writeIndex([...networks.map(({ chainId }) => chainId), SOLANA]);
  await writeIcons(join(modules, "core/dist/svgs/tokens/background"), found);
} finally {
  rmSync(temporary, { recursive: true });
}

/** Address, symbol, name, decimals, and the price feed in dollars on Ethereum if there is one. */
type Row = [address: string, symbol: string, name: string, decimals: number, usdFeed?: string];

async function verify(
  network: Source,
  popular: readonly Entry[],
  prices: ReadonlyMap<string, Price>,
): Promise<readonly Row[]> {
  const candidates = new Map<string, { symbol: string; name: string }>();
  for (const [symbol, address] of Object.entries(extras[network.chainId] ?? {})) {
    const name = popular.find((entry) => entry.symbol.toUpperCase() === symbol)?.name;
    candidates.set(getAddress(address), { symbol, name: name ?? "" });
  }
  for (const { symbol, name, addresses } of popular) {
    const address = addresses[network.name];
    if (!address || !isAddress(address, { strict: false })) continue;
    if (ownCurrencies.has(address.toLowerCase())) continue;
    const id = getAddress(address);
    if (!candidates.has(id)) candidates.set(id, { symbol, name });
  }

  const client = createPublicClient({ transport: http(network.rpcUrl) });
  const addresses = [...candidates.keys()] as Address[];
  const contracts = addresses.flatMap((address) =>
    (["symbol", "decimals", "name"] as const).map(
      (functionName) => ({ address, abi: erc20Abi, functionName }) as const,
    ),
  );
  const answers = await client.multicall({
    contracts,
    multicallAddress: network.multicall ?? MULTICALL,
    batchSize: 8_192,
  });
  const rows: Row[] = [];
  const refused: string[] = [];
  addresses.forEach((address, index) => {
    const expected = candidates.get(address);
    const [symbol, decimals, name] = answers
      .slice(index * 3, index * 3 + 3)
      .map(({ result }) => result);
    if (!expected || typeof symbol !== "string" || typeof decimals !== "number") {
      refused.push(`${expected?.symbol} (no token)`);
    } else if (!isSameSymbol(symbol, expected.symbol)) {
      refused.push(`${expected.symbol} (is ${symbol})`);
    } else {
      rows.push([address, symbol, expected.name || String(name), decimals]);
    }
  });
  return addPrices(network.chainId, network.llama, rows, refused, prices);
}

/** Solana does not keep the symbols with the tokens, so here DefiLlama has to know them. */
async function verifySolana(
  popular: readonly Entry[],
  prices: ReadonlyMap<string, Price>,
): Promise<readonly Row[]> {
  const candidates = popular.filter(({ addresses }) => addresses.solana);
  const mints = candidates.map(({ addresses }) => addresses.solana ?? "");
  const known = await fetchOtherPrices("solana", mints);
  const rows: Row[] = [];
  const refused: string[] = [];
  candidates.forEach(({ symbol, name }, index) => {
    const mint = mints[index] ?? "";
    const actual = known.get(mint);
    if (!actual || !isSameSymbol(actual.symbol, symbol)) {
      refused.push(`${symbol} (is ${actual?.symbol ?? "unknown"})`);
      return;
    }
    const title = actual.symbol.replace(/^[a-z]+$/, (text) => text.toUpperCase());
    rows.push([mint, title, name, actual.decimals]);
  });
  return addPrices(SOLANA, "solana", rows, refused, prices);
}

/** Adds the feed to each token whose price it really is. */
async function addPrices(
  chainId: string,
  llama: string,
  rows: readonly Row[],
  refused: string[],
  prices: ReadonlyMap<string, Price>,
): Promise<readonly Row[]> {
  const known = llama
    ? await fetchOtherPrices(
        llama,
        rows.map(([address]) => address),
      )
    : new Map<string, OtherPrice>();
  const doubts: string[] = [];
  const priced = rows.map((row): Row => {
    const [address, symbol, name, decimals] = row;
    const candidate = prices.get(sameAs[symbol] ?? plain(symbol)) ?? prices.get(original(symbol));
    const other = known.get(address)?.price;
    if (!candidate || !other) return row;
    if (Math.abs(candidate.price / other - 1) > MAX_DIFFERENCE) {
      doubts.push(`${symbol} (${candidate.price} or ${other})`);
      return row;
    }
    return [address, symbol, name, decimals, candidate.feed];
  });
  const count = priced.filter(([, , , , feed]) => feed).length;
  console.log(`${chainId}: ${rows.length} tokens, ${count} with a price`);
  if (refused.length > 0) console.log(`  left out: ${refused.join(", ")}`);
  if (doubts.length > 0) console.log(`  without a price: ${doubts.join(", ")}`);
  return priced;
}

interface Price {
  readonly feed: string;
  readonly price: number;
}

/** Returns the feeds in dollars on Ethereum that work, by symbol. */
async function fetchPrices(): Promise<ReadonlyMap<string, Price>> {
  const all = (await (await fetch(PRICES)).json()) as readonly {
    readonly path: string;
    readonly proxyAddress: string | null;
    readonly decimals: number;
    readonly feedCategory: string;
    readonly docs: { baseAsset?: string; quoteAsset?: string; productType?: string };
  }[];
  const candidates = all
    .filter(
      ({ proxyAddress, decimals, feedCategory, docs }) =>
        proxyAddress &&
        decimals === 8 &&
        feedCategory !== "deprecating" &&
        docs.productType === "Price" &&
        docs.quoteAsset === "USD" &&
        docs.baseAsset,
    )
    // The plain feed of a pair has the shortest name.
    .sort((one, other) => one.path.length - other.path.length);
  const client = createPublicClient({ transport: http(networks[0]?.rpcUrl) });
  const abi = parseAbi([
    "function latestRoundData() view returns (uint80, int256 answer, uint256, uint256, uint80)",
  ]);
  const answers = await client.multicall({
    contracts: candidates.map(
      ({ proxyAddress }) =>
        ({ address: proxyAddress as Address, abi, functionName: "latestRoundData" }) as const,
    ),
    multicallAddress: MULTICALL,
  });
  const prices = new Map<string, Price>();
  candidates.forEach(({ proxyAddress, docs }, index) => {
    const [, answer = 0n, , updatedAt = 0n] = answers[index]?.result ?? [];
    const symbol = plain(docs.baseAsset ?? "");
    const isFresh = Date.now() / 1000 - Number(updatedAt) < 26 * 60 * 60;
    if (!isFresh || prices.has(symbol)) return;
    prices.set(symbol, { feed: getAddress(proxyAddress ?? ""), price: Number(answer) / 1e8 });
  });
  return prices;
}

interface OtherPrice {
  readonly price: number;
  readonly decimals: number;
  readonly symbol: string;
}

async function fetchOtherPrices(
  network: string,
  addresses: readonly string[],
): Promise<ReadonlyMap<string, OtherPrice>> {
  const known = new Map<string, OtherPrice>();
  for (let start = 0; start < addresses.length; start += 60) {
    const ids = addresses.slice(start, start + 60).map((address) => `${network}:${address}`);
    const response = await fetch(OTHER_PRICES + ids.join(","));
    const { coins } = (await response.json()) as { coins: Record<string, OtherPrice> };
    for (const [id, coin] of Object.entries(coins)) known.set(id.slice(network.length + 1), coin);
  }
  return known;
}

/** One line for each token, so that changes are easy to review. */
function writeList(chainId: string, list: readonly Row[]): void {
  const lines = list.map((row) => `  ${JSON.stringify(row)}`).join(",\n");
  writeFileSync(join(output, `lists/${chainId.replace(":", "-")}.json`), `[\n${lines}\n]\n`);
}

function writeIndex(chainIds: readonly string[]): void {
  const entries = chainIds.map((chainId) => {
    const file = `./lists/${chainId.replace(":", "-")}.json`;
    return `  "${chainId}": () => import("${file}", { with: { type: "json" } }),`;
  });
  const code = `// Written by scripts/update-tokens.ts.
/** Loads the list of a network, by CAIP-2 id. */
export const lists: Readonly<Record<string, () => Promise<{ readonly default: unknown }>>> = {
${entries.join("\n")}
};
`;
  writeFileSync(join(output, "lists.ts"), code);
}

async function writeIcons(folder: string, found: ReadonlySet<string>): Promise<void> {
  rmSync(join(output, "icons"), { recursive: true, force: true });
  mkdirSync(join(output, "icons"), { recursive: true });
  const written: string[] = [];
  const isFound = (symbol: string): boolean =>
    [...found].some((actual) => [plain(actual), plain(sameAs[actual] ?? "")].includes(symbol));
  for (const symbol of WITH_ICON.split(" ")) {
    const file = join(folder, `${symbol}.svg.js`);
    if (!isFound(symbol) || !existsSync(file)) {
      console.log(`There is no icon or no token for ${symbol}`);
      continue;
    }
    const { default: svg }: { default: string } = await import(file);
    writeFileSync(
      join(output, `icons/${symbol}.svg`),
      `${svg.replace(/\s+/g, " ").replaceAll("> <", "><").replace(' class="web3icons"', "").trim()}\n`,
    );
    written.push(symbol);
  }
  /** `1INCH` is no name for a variable. */
  const nameOf = (symbol: string): string => `icon${symbol}`;
  const imports = written.map((symbol) => `import ${nameOf(symbol)} from "./icons/${symbol}.svg";`);
  const code = `// Written by scripts/update-tokens.ts.
${imports.join("\n")}

/** By symbol, in capitals. THIRD-PARTY-NOTICES.md says where they come from. */
export const tokenIcons: Readonly<Record<string, string>> = {
${written.map((symbol) => `  "${symbol}": ${nameOf(symbol)},`).join("\n")}
};
`;
  writeFileSync(join(output, "icons.ts"), code);
}

function plain(symbol: string): string {
  return symbol
    .toUpperCase()
    .replaceAll("₮", "T")
    .replace(/[^A-Z0-9]/g, "");
}

/** Versions that came over a bridge often have a character more, such as USDC.e or USD₮0. */
function original(symbol: string): string {
  return plain(symbol).replace(/[E0]$/, "");
}

function isSameSymbol(actual: string, expected: string): boolean {
  const [one, other] = [plain(actual), plain(expected)];
  return one !== "" && (one === other || original(actual) === other);
}
