import { RpcError } from "./errors.ts";
import type { Eip1193Provider } from "./injected.ts";
import type { Session } from "./session.ts";

export interface EthereumProviderEvents {
  accountsChanged: readonly string[];
  /** The new chain id, in hex. */
  chainChanged: string;
  disconnect: RpcError;
}

/** An EIP-1193 provider, as viem, ethers and other Ethereum libraries expect. */
export interface EthereumProvider extends Eip1193Provider {
  on<Name extends keyof EthereumProviderEvents>(
    event: Name,
    handler: (value: EthereumProviderEvents[Name]) => void,
  ): void;
  removeListener<Name extends keyof EthereumProviderEvents>(
    event: Name,
    handler: (value: EthereumProviderEvents[Name]) => void,
  ): void;
}

export interface EthereumProviderOptions {
  /** The chain to start with, such as 1. Defaults to the first one the user approved. */
  readonly chainId?: number;
}

const UNSUPPORTED_CHAIN = 4902;
const DISCONNECTED = 4900;

/**
 * Lets Ethereum libraries use a session.
 *
 * It answers questions about accounts and chains itself, and passes everything else on to the
 * wallet. Wallets sign and send, but few of them answer calls that only read the chain. Use an RPC
 * endpoint of your own for those.
 */
export function createEthereumProvider(
  session: Session,
  options: EthereumProviderOptions = {},
): EthereumProvider {
  const chainsOf = (accounts: readonly string[]): number[] => [
    ...new Set(
      accounts.flatMap((account) => {
        const [namespace, reference] = account.split(":");
        return namespace === "eip155" ? [Number(reference)] : [];
      }),
    ),
  ];
  const addressesOn = (chainId: number): string[] =>
    session.accounts
      .filter((account) => account.startsWith(`eip155:${chainId}:`))
      .map((account) => account.split(":")[2] ?? "");

  const approved = chainsOf(session.accounts);
  const [first] = approved;
  if (first === undefined) throw new Error("The session has no account on an eip155 chain");
  let active =
    options.chainId !== undefined && approved.includes(options.chainId) ? options.chainId : first;

  type Handlers = {
    [Name in keyof EthereumProviderEvents]: Set<(value: EthereumProviderEvents[Name]) => void>;
  };
  const handlers: Handlers = {
    accountsChanged: new Set(),
    chainChanged: new Set(),
    disconnect: new Set(),
  };
  session.onAccountsChange(() => {
    for (const handler of handlers.accountsChanged) handler(addressesOn(active));
  });
  session.onDisconnect(() => {
    const reason = new RpcError(DISCONNECTED, "The wallet disconnected");
    for (const handler of handlers.disconnect) handler(reason);
  });

  const switchChain = (params: unknown): null => {
    const [target] = Array.isArray(params) ? params : [];
    const chainId = Number((target as { chainId?: unknown } | undefined)?.chainId);
    if (!chainsOf(session.accounts).includes(chainId)) {
      throw new RpcError(UNSUPPORTED_CHAIN, `The wallet did not approve chain ${chainId}`);
    }
    if (chainId !== active) {
      active = chainId;
      for (const handler of handlers.chainChanged) handler(`0x${chainId.toString(16)}`);
    }
    return null;
  };

  return {
    async request({ method, params }) {
      switch (method) {
        case "eth_accounts":
        case "eth_requestAccounts":
          return addressesOn(active);
        case "eth_chainId":
          return `0x${active.toString(16)}`;
        case "net_version":
          return String(active);
        case "wallet_switchEthereumChain":
          return switchChain(params);
        default:
          return session.request({
            chainId: `eip155:${active}`,
            method,
            ...(params !== undefined && { params }),
          });
      }
    },
    on: (event, handler) => {
      handlers[event].add(handler);
    },
    removeListener: (event, handler) => {
      handlers[event].delete(handler);
    },
  };
}
