import { type Call, getCapabilities, sendCalls } from "./calls.ts";
import { RpcError, RpcErrorCode } from "./errors.ts";
import type { Eip1193Provider } from "./injected.ts";
import { isRecord } from "./protocol.ts";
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
  /**
   * Answers what only reads a chain, such as `eth_call`. Pass the requests on to an RPC endpoint.
   * Without it, the wallet is asked, and few wallets answer.
   */
  readonly read?: (
    chainId: number,
    request: { readonly method: string; readonly params?: unknown },
  ) => Promise<unknown>;
}

const UNSUPPORTED_CHAIN = 4902;
const DISCONNECTED = 4900;
const UNSUPPORTED_CAPABILITY = 5700;
/** The others that start like this need the wallet, or a connection that stays open. */
const READS = /^eth_(?!sign|send|decrypt|getEncryptionPublicKey|subscribe|unsubscribe)/;

/**
 * Lets Ethereum libraries use a session.
 *
 * It answers questions about accounts and chains itself, and passes everything else on to the
 * wallet. Batches (`wallet_sendCalls`) work with every wallet, because {@link sendCalls} takes the
 * place of one that does not know them.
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

  const sendBatch = async (params: unknown): Promise<unknown> => {
    const [batch] = Array.isArray(params) ? params : [];
    const calls = isRecord(batch) ? readCalls(batch.calls) : null;
    if (!isRecord(batch) || !calls) {
      throw new RpcError(RpcErrorCode.InvalidParams, "This is not a batch of calls");
    }
    const { chainId: target = active, from: sender = addressesOn(active)[0] } = batch;
    const [chainId, from] = [`eip155:${Number(target)}`, String(sender)];
    // A wallet that knows batches gets this one as it is, with everything that the app wants.
    if ("atomic" in (await getCapabilities(session, chainId, from))) {
      return session.request({ chainId, method: "wallet_sendCalls", params });
    }
    if ([batch, ...(batch.calls as unknown[])].some(needsMore)) {
      throw new RpcError(UNSUPPORTED_CAPABILITY, "The wallet cannot do all that the app asks for");
    }
    const isAtomic = batch.atomicRequired === true;
    return { id: await sendCalls(session, { chainId, from, calls, isAtomic }) };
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
        case "wallet_sendCalls":
          return sendBatch(params);
        default:
          if (options.read && READS.test(method)) {
            return options.read(active, { method, ...(params !== undefined && { params }) });
          }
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

function readCalls(value: unknown): readonly Call[] | null {
  if (!Array.isArray(value) || !value.every(isRecord)) return null;
  try {
    return value.map(({ to, data, value }) => ({
      ...(typeof to === "string" && { to }),
      ...(typeof data === "string" && { data }),
      ...(value !== undefined && { value: BigInt(String(value)) }),
    }));
  } catch {
    return null;
  }
}

/** Whether the app insists on something that only a wallet that knows batches could do. */
function needsMore(value: unknown): boolean {
  const { capabilities } = isRecord(value) ? value : {};
  return (
    isRecord(capabilities) &&
    Object.values(capabilities).some((wish) => !(isRecord(wish) && wish.optional === true))
  );
}
