import {
  chainsFor,
  connectInjected,
  type InjectedWallet,
  watchInjectedWallets,
} from "./injected.ts";
import { KISINODE_CHAIN_ID } from "./kisinode/address.ts";
import { createKisinodeWallet } from "./kisinode/wallet.ts";
import type { Session } from "./session.ts";
import { connectSolana, type SolanaWallet, watchSolanaWallets } from "./solana-wallets.ts";

/** A browser extension for any kind of chain, or a wallet that works like one. */
export type ExtensionWallet = InjectedWallet | SolanaWallet;

export interface ConnectExtensionOptions {
  /** CAIP-2 ids of the chains the app asks for. The extension uses the ones it can. */
  readonly chains: readonly string[];
  /** Connects only if the user has already allowed it, and never shows a window. */
  readonly silent?: boolean;
}

/**
 * Discovers the extensions that support at least one kind of the given chains.
 *
 * An extension for both Ethereum and Solana appears once for each, because it connects to them
 * separately. For Kisinode, the list has the wallet of that network, which is a website and always
 * there. Extensions cannot be used on it, see `KISINODE_CHAIN_ID`. Calls the handler with the full
 * list each time it changes. Returns a function that stops watching.
 */
export function watchExtensions(
  chains: readonly string[],
  onChange: (wallets: readonly ExtensionWallet[]) => void,
): () => void {
  const uses = (namespace: string): boolean =>
    chains.some((chain) => chain.startsWith(`${namespace}:`));
  // The app can announce one of its own, for example for a test network on this computer.
  const kisinode =
    chains.includes(KISINODE_CHAIN_ID) && typeof window !== "undefined"
      ? createKisinodeWallet()
      : null;
  let ethereum: readonly InjectedWallet[] = [];
  let solana: readonly ExtensionWallet[] = [];
  const report = (): void => {
    const isAnnounced = ethereum.some(({ provider }) => provider.isKisinode);
    onChange([...ethereum, ...(kisinode && !isAnnounced ? [kisinode] : []), ...solana]);
  };
  const stops = [
    uses("eip155") &&
      watchInjectedWallets((wallets) => {
        ethereum = wallets.filter((wallet) => chainsFor(wallet, chains).length > 0);
        report();
      }),
    uses("solana") &&
      watchSolanaWallets((wallets) => {
        solana = wallets;
        report();
      }),
  ];
  if (kisinode && ethereum.length === 0) report();
  return () => {
    for (const stop of stops) if (stop) stop();
  };
}

/** Asks an extension for its accounts and opens a session with it. */
export function connectExtension(
  wallet: ExtensionWallet,
  options: ConnectExtensionOptions,
): Promise<Session> {
  return "provider" in wallet ? connectInjected(wallet, options) : connectSolana(wallet, options);
}

/** Returns what to store to recognise the extension after a reload. Its `id` can change. */
export function extensionKey(wallet: ExtensionWallet): string {
  return "provider" in wallet ? wallet.rdns : wallet.id;
}
