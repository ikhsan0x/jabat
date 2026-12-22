import type { Eip1193Provider, ExtensionWallet } from "@jabat/core";
import type { Network } from "./networks/network.ts";

/** The error for a network that the wallet does not have, as MetaMask introduced it. */
const UNKNOWN_CHAIN = 4902;

function providerOf(wallet: ExtensionWallet): Eip1193Provider | null {
  return "provider" in wallet ? wallet.provider : null;
}

/** Returns the network that an Ethereum extension uses now, or `null` if it does not say. */
export async function currentChain(wallet: ExtensionWallet): Promise<string | null> {
  try {
    return toChainId(await providerOf(wallet)?.request({ method: "eth_chainId" }));
  } catch {
    return null;
  }
}

/** Calls the handler when the user picks another network in the extension. */
export function watchChain(
  wallet: ExtensionWallet,
  onChange: (chainId: string) => void,
): () => void {
  const provider = providerOf(wallet);
  const handleChange = (value: unknown): void => {
    const chainId = toChainId(value);
    if (chainId) onChange(chainId);
  };
  provider?.on?.("chainChanged", handleChange);
  return () => provider?.removeListener?.("chainChanged", handleChange);
}

/** Asks the extension to use the network, and to add it first if it has to. */
export async function switchChain(wallet: ExtensionWallet, network: Network): Promise<void> {
  const provider = providerOf(wallet);
  if (!provider || !network.chainId.startsWith("eip155:")) return;
  const chainId = `0x${Number(network.chainId.slice("eip155:".length)).toString(16)}`;
  const change = (): Promise<unknown> =>
    provider.request({ method: "wallet_switchEthereumChain", params: [{ chainId }] });
  try {
    await change();
  } catch (error) {
    if (!isUnknownChain(error) || !network.rpcUrl) throw error;
    const { name, symbol, decimals, rpcUrl, explorerUrl } = network;
    await provider.request({
      method: "wallet_addEthereumChain",
      params: [
        {
          chainId,
          chainName: name,
          nativeCurrency: { name: symbol, symbol, decimals },
          rpcUrls: [rpcUrl],
          ...(explorerUrl && { blockExplorerUrls: [explorerUrl] }),
        },
      ],
    });
    // Wallets are free to add a network without using it.
    await change();
  }
}

/** Some wallets wrap the error in another one. */
function isUnknownChain(error: unknown): boolean {
  const { code, data } = (error ?? {}) as {
    code?: unknown;
    data?: { originalError?: { code?: unknown } };
  };
  return code === UNKNOWN_CHAIN || data?.originalError?.code === UNKNOWN_CHAIN;
}

function toChainId(value: unknown): string | null {
  const reference = Number(value);
  return Number.isSafeInteger(reference) && reference > 0 ? `eip155:${reference}` : null;
}
