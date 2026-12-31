import { JabatError, RpcError, RpcErrorCode, toRpcError } from "./errors.ts";
import { KISINODE_CHAIN_ID } from "./kisinode/address.ts";
import { PendingCalls } from "./pending-calls.ts";
import { isRecord } from "./protocol.ts";
import {
  DEFAULT_REQUEST_TIMEOUT_MS,
  type RequestOptions,
  type Session,
  type WalletRequest,
} from "./session.ts";

/** The part of an EIP-1193 provider that Jabat relies on. */
export interface Eip1193Provider {
  request(args: { method: string; params?: unknown }): Promise<unknown>;
  on?(event: string, handler: (value: unknown) => void): unknown;
  removeListener?(event: string, handler: (value: unknown) => void): unknown;
  /** Says that it is a wallet of Kisinode. Those know no other network. */
  readonly isKisinode?: boolean;
}

/** A browser extension wallet that announced itself through EIP-6963. */
export interface InjectedWallet {
  readonly id: string;
  /** Self-declared by the extension, like `rdns` and `icon`. */
  readonly name: string;
  /** Usually a reversed domain, such as `io.metamask`. Empty for `window.ethereum`. */
  readonly rdns: string;
  /** A `data:` URI. Render it with `<img>` only, because an SVG can contain scripts. */
  readonly icon: string | null;
  readonly provider: Eip1193Provider;
}

function parseAnnouncement(detail: unknown): InjectedWallet | null {
  if (!isRecord(detail) || !isRecord(detail.info) || !isRecord(detail.provider)) return null;
  const { uuid, name, rdns, icon } = detail.info;
  if (typeof uuid !== "string" || typeof name !== "string" || typeof rdns !== "string") return null;
  if (typeof detail.provider.request !== "function") return null;
  return {
    id: uuid,
    name,
    rdns,
    icon: typeof icon === "string" && icon.startsWith("data:image/") ? icon : null,
    provider: detail.provider as unknown as Eip1193Provider,
  };
}

/**
 * Discovers extension wallets through EIP-6963.
 *
 * Calls the handler with the full list each time a new wallet appears. When no wallet
 * announces itself, the list holds `window.ethereum`, if there is one. Returns a function
 * that stops watching. Does nothing outside a browser.
 */
export function watchInjectedWallets(
  onChange: (wallets: readonly InjectedWallet[]) => void,
): () => void {
  if (typeof window === "undefined") return () => {};
  const wallets = new Map<string, InjectedWallet>();
  const handleAnnouncement = (event: Event): void => {
    const wallet = parseAnnouncement((event as CustomEvent<unknown>).detail);
    // Wallets announce themselves again whenever any script on the page asks.
    if (!wallet || wallets.has(wallet.id)) return;
    wallets.set(wallet.id, wallet);
    onChange([...wallets.values()]);
  };
  window.addEventListener("eip6963:announceProvider", handleAnnouncement);
  window.dispatchEvent(new Event("eip6963:requestProvider"));
  // Some wallets, mostly the browsers inside wallet apps, only offer the older `window.ethereum`.
  // It does not say whose it is, and extensions overwrite each other's, so it is a last resort.
  const legacy: unknown = (window as { ethereum?: unknown }).ethereum;
  if (wallets.size === 0 && isRecord(legacy) && typeof legacy.request === "function") {
    onChange([
      {
        id: "window.ethereum",
        name: "Browser wallet",
        rdns: "",
        icon: null,
        provider: legacy as unknown as Eip1193Provider,
      },
    ]);
  }
  return () => window.removeEventListener("eip6963:announceProvider", handleAnnouncement);
}

export interface ConnectInjectedOptions {
  /** CAIP-2 ids of the chains the app asks for. Only `eip155` chains are used. */
  readonly chains: readonly string[];
  /** Connects only if the user has already allowed it, and never shows a window. */
  readonly silent?: boolean;
}

/**
 * Returns which of the chains the accounts of a wallet exist on.
 *
 * Extensions have one address for all `eip155` chains, but Kisinode is an exception: its addresses
 * come from another kind of key. An extension would show one there that nobody can ever use, and
 * whatever the user receives would be lost.
 */
export function chainsFor({ provider }: InjectedWallet, chains: readonly string[]): string[] {
  const isKisinode = provider.isKisinode === true;
  return chains.filter(
    (chain) => /^eip155:\d+$/.test(chain) && (chain === KISINODE_CHAIN_ID) === isKisinode,
  );
}

/** Asks an extension wallet for its accounts and opens a session with it. */
export async function connectInjected(
  wallet: InjectedWallet,
  options: ConnectInjectedOptions,
): Promise<Session> {
  const chains = chainsFor(wallet, options.chains);
  if (chains.length === 0) {
    throw new JabatError("invalid_argument", `${wallet.name} supports none of the chains`);
  }
  let result: unknown;
  try {
    result = await wallet.provider.request({
      method: options.silent ? "eth_accounts" : "eth_requestAccounts",
    });
  } catch (error) {
    if (error instanceof JabatError) throw error;
    const rpcError = toRpcError(error);
    if (rpcError.code !== RpcErrorCode.UserRejected) throw rpcError;
    throw new JabatError("rejected", "The wallet rejected the connection", { cause: rpcError });
  }
  const addresses = parseAddresses(result);
  if (addresses.length === 0) {
    throw new JabatError("rejected", "The wallet shared no accounts");
  }
  return new InjectedSession(wallet.provider, chains, addresses);
}

/**
 * What the wallet answers whatever its chain is, and without a window. The user must not be asked to
 * switch for it, and it need not wait for them.
 */
const ANSWERED_ANYWHERE: ReadonlySet<string> = new Set([
  "wallet_getCapabilities",
  "wallet_getCallsStatus",
]);

class InjectedSession implements Session {
  accounts: readonly string[];
  readonly #provider: Eip1193Provider;
  readonly #chains: readonly string[];
  readonly #accountHandlers = new Set<(accounts: readonly string[]) => void>();
  readonly #disconnectHandlers = new Set<() => void>();
  readonly #calls = new PendingCalls();
  #queue: Promise<unknown> = Promise.resolve();
  #ended = false;

  constructor(provider: Eip1193Provider, chains: readonly string[], addresses: readonly string[]) {
    this.#provider = provider;
    this.#chains = chains;
    this.accounts = this.#toAccounts(addresses);
    provider.on?.("accountsChanged", this.#handleAccountsChanged);
  }

  request(request: WalletRequest, options: RequestOptions = {}): Promise<unknown> {
    const { timeoutMs = DEFAULT_REQUEST_TIMEOUT_MS } = options;
    const { method, params } = request;
    if (ANSWERED_ANYWHERE.has(method)) return this.#call({ method, params }, timeoutMs);
    // An extension has one active chain for the whole page. Requests run one at a time, so
    // that switching the chain for one of them cannot redirect another.
    const result = this.#queue.then(() => this.#run(request, timeoutMs));
    this.#queue = result.catch(() => {});
    return result;
  }

  onAccountsChange(handler: (accounts: readonly string[]) => void): () => void {
    this.#accountHandlers.add(handler);
    return () => this.#accountHandlers.delete(handler);
  }

  onDisconnect(handler: () => void): () => void {
    this.#disconnectHandlers.add(handler);
    return () => this.#disconnectHandlers.delete(handler);
  }

  /** Ends the session in this app. The extension may still remember the permission. */
  async disconnect(): Promise<void> {
    this.#end();
    // This one remembers it in the storage of the app, where nothing should stay behind.
    if (this.#provider.isKisinode) {
      await this.#provider.request({ method: "wallet_revokePermissions" }).catch(() => {});
    }
  }

  close(): void {
    this.#disconnectHandlers.clear();
    this.#end();
  }

  async #run({ chainId, method, params }: WalletRequest, timeoutMs: number): Promise<unknown> {
    if (!this.#chains.includes(chainId)) {
      throw new RpcError(RpcErrorCode.Unauthorized, `Chain not approved: ${chainId}`);
    }
    const target = Number(chainId.slice("eip155:".length));
    const active = await this.#call({ method: "eth_chainId" }, timeoutMs);
    if (Number(active) !== target) {
      await this.#call(
        {
          method: "wallet_switchEthereumChain",
          params: [{ chainId: `0x${target.toString(16)}` }],
        },
        timeoutMs,
      );
    }
    return this.#call({ method, ...(params !== undefined && { params }) }, timeoutMs);
  }

  async #call(args: { method: string; params?: unknown }, timeoutMs: number): Promise<unknown> {
    if (this.#ended) throw new JabatError("disconnected", "The session ended");
    try {
      return await this.#calls.run(() => this.#provider.request(args), timeoutMs);
    } catch (error) {
      throw error instanceof JabatError ? error : toRpcError(error);
    }
  }

  readonly #handleAccountsChanged = (value: unknown): void => {
    const accounts = this.#toAccounts(parseAddresses(value));
    if (accounts.length === 0) {
      this.#end();
      return;
    }
    if (accounts.join() === this.accounts.join()) return;
    this.accounts = accounts;
    for (const handler of this.#accountHandlers) handler(accounts);
  };

  #toAccounts(addresses: readonly string[]): string[] {
    return this.#chains.flatMap((chain) => addresses.map((address) => `${chain}:${address}`));
  }

  #end(): void {
    if (this.#ended) return;
    this.#ended = true;
    this.#provider.removeListener?.("accountsChanged", this.#handleAccountsChanged);
    this.#calls.abandon(new JabatError("disconnected", "The session ended"));
    for (const handler of this.#disconnectHandlers) handler();
    this.#disconnectHandlers.clear();
    this.#accountHandlers.clear();
  }
}

function parseAddresses(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter(
    (item): item is string => typeof item === "string" && /^0x[0-9a-fA-F]{40}$/.test(item),
  );
}
