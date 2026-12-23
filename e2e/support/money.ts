import type { Network, Networks } from "./networks.ts";
import { encodeName } from "./networks.ts";

export const ETHER = 10n ** 18n;

export const USDC = "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48";
export const DAI = "0x6B175474E89094C44Da98b954EedeAC495271d0F";
export const SEPOLIA_USDC = "0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238";

const ETHER_FEED = "0x5f4ec3df9cbd43714fe2740f5e3616155c5b8419";
const USDC_FEED = "0x8fffffd4afb6115b954bd326cbe7b4ba576818f6";
const DAI_FEED = "0xaed0c38402a5d19df6e4c03f4e2dced6e29c1ee9";

/** Gives someone two ether and 1,500 USDC on Ethereum, one ether elsewhere, and a name. */
export function makeRich(networks: Networks, owner: string, name: string): void {
  const { ethereum, optimism, sepolia } = networks;
  const address = owner.toLowerCase();
  ethereum.balances[address] = 2n * ETHER;
  optimism.balances[address] = ETHER;
  sepolia.balances[address] = ETHER;
  addToken(ethereum, USDC, 6, { [address]: 1_500_000_000n });
  addToken(ethereum, DAI, 18, { [address]: 20n * ETHER });
  ethereum.prices[ETHER_FEED] = 200_000_000_000n;
  ethereum.prices[USDC_FEED] = 100_000_000n;
  ethereum.prices[DAI_FEED] = 100_000_000n;
  ethereum.ownNames[address] = name;
  ethereum.names[encodeName(name)] = owner as `0x${string}`;
}

function addToken(
  network: Network,
  token: string,
  decimals: number,
  balances: Record<string, bigint>,
): void {
  network.tokens[token.toLowerCase()] = { decimals, balances };
}
