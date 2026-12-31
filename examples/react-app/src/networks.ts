import { KISINODE_CHAIN_ID } from "@jabat/core";
import type { NetworkConfig } from "@jabat/react";

/** Free endpoints for trying things out. A real app has its own, which sees fewer strangers. */
export const SEPOLIA_RPC_URL = "https://ethereum-sepolia-rpc.publicnode.com";

export const networks: Readonly<Record<string, NetworkConfig>> = {
  "eip155:1": { rpcUrl: "https://ethereum-rpc.publicnode.com" },
  "eip155:10": { rpcUrl: "https://optimism-rpc.publicnode.com" },
  "eip155:11155111": { rpcUrl: SEPOLIA_RPC_URL },
  [KISINODE_CHAIN_ID]: {
    rpcUrl: "https://rpc.kevincode.space",
    tokens: [
      {
        address: "0x4b49534900000000000000000000000000000001",
        symbol: "WKISI",
        name: "Wrapped KISI",
        decimals: 18,
      },
    ],
  },
};
