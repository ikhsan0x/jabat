import { base58, base64 } from "@scure/base";
import { JabatError, RpcError, RpcErrorCode, toRpcError } from "./errors.ts";
import { PendingCalls } from "./pending-calls.ts";
import { isRecord } from "./protocol.ts";
import {
  DEFAULT_REQUEST_TIMEOUT_MS,
  type RequestOptions,
  type Session,
  type WalletRequest,
} from "./session.ts";

/** An account, as defined by the Wallet Standard. */
export interface StandardAccount {
  readonly address: string;
  readonly chains: readonly string[];
}

/** The part of the Wallet Standard that Jabat relies on. */
export interface StandardWallet {
  readonly name: string;
  readonly icon: string;
  readonly chains: readonly string[];
  readonly accounts: readonly StandardAccount[];
  readonly features: Readonly<Record<string, unknown>>;
}

/** A browser extension for Solana that announced itself through the Wallet Standard. */
export interface SolanaWallet {
  readonly id: string;
  /** Self-declared by the extension, like `icon`. */
  readonly name: string;
  /** A `data:` URI. Render it with `<img>` only, because an SVG can contain scripts. */
  readonly icon: string | null;
  readonly standard: StandardWallet;
}

/** The Wallet Standard has its own names for the chains that CAIP-2 calls by their first block. */
const CHAIN_NAMES: ReadonlyMap<string, string> = new Map([
  ["solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp", "solana:mainnet"],
  ["solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1", "solana:devnet"],
  ["solana:4uhcVJyU9pJkvQyS88uRDiswHXSCkY3z", "solana:testnet"],
]);

const UNSUPPORTED_METHOD = 4200;

interface Features {
  "standard:connect": {
    connect(input?: { silent?: boolean }): Promise<{ accounts: readonly StandardAccount[] }>;
  };
  "standard:disconnect": { disconnect(): Promise<void> };
  "standard:events": {
    on(
      event: "change",
      listener: (change: { accounts?: readonly StandardAccount[] }) => void,
    ): () => void;
  };
  "solana:signMessage": {
    signMessage(input: {
      account: StandardAccount;
      message: Uint8Array;
    }): Promise<readonly { signature: Uint8Array }[]>;
  };
  "solana:signTransaction": {
    signTransaction(input: {
      account: StandardAccount;
      transaction: Uint8Array;
      chain: string;
    }): Promise<readonly { signedTransaction: Uint8Array }[]>;
  };
  "solana:signAndSendTransaction": {
    signAndSendTransaction(input: {
      account: StandardAccount;
      transaction: Uint8Array;
      chain: string;
      options?: object;
    }): Promise<readonly { signature: Uint8Array }[]>;
  };
}

function featureOf<Name extends keyof Features>(
  wallet: StandardWallet,
  name: Name,
): Features[Name] | undefined {
  return wallet.features[name] as Features[Name] | undefined;
}

function isSolanaWallet(value: unknown): value is StandardWallet {
  return (
    isRecord(value) &&
    typeof value.name === "string" &&
    Array.isArray(value.chains) &&
    value.chains.some((chain) => typeof chain === "string" && chain.startsWith("solana:")) &&
    isRecord(value.features) &&
    isRecord(value.features["standard:connect"])
  );
}

/**
 * Discovers extensions for Solana through the Wallet Standard.
 *
 * Calls the handler with the full list each time it changes. Returns a function that stops
 * watching. Does nothing outside a browser.
 */
export function watchSolanaWallets(
  onChange: (wallets: readonly SolanaWallet[]) => void,
): () => void {
  if (typeof window === "undefined") return () => {};
  const found = new Map<string, SolanaWallet>();
  let isWatching = true;
  const report = (): void => {
    if (isWatching) onChange([...found.values()]);
  };

  const register = (...wallets: unknown[]): (() => void) => {
    const added = wallets.filter(isSolanaWallet).flatMap((standard): SolanaWallet[] => {
      const id = `solana:${standard.name}`;
      if (found.has(id)) return [];
      const { name, icon } = standard;
      const isImage = typeof icon === "string" && icon.startsWith("data:image/");
      return [{ id, name, icon: isImage ? icon : null, standard }];
    });
    for (const wallet of added) found.set(wallet.id, wallet);
    if (added.length > 0) report();
    return () => {
      for (const { id } of added) found.delete(id);
      if (added.length > 0) report();
    };
  };

  const api = Object.freeze({ register });
  const handleRegistration = (event: Event): void => {
    const { detail } = event as CustomEvent<unknown>;
    if (typeof detail === "function") detail(api);
  };
  window.addEventListener("wallet-standard:register-wallet", handleRegistration);
  window.dispatchEvent(new CustomEvent("wallet-standard:app-ready", { detail: api }));
  return () => {
    isWatching = false;
    window.removeEventListener("wallet-standard:register-wallet", handleRegistration);
  };
}

export interface ConnectSolanaOptions {
  /** CAIP-2 ids of the chains the app asks for. Only `solana` chains are used. */
  readonly chains: readonly string[];
  /** Connects only if the user has already allowed it, and never shows a window. */
  readonly silent?: boolean;
}

/**
 * Asks an extension for its Solana accounts and opens a session with it.
 *
 * The session answers `solana_signMessage`, `solana_signTransaction` and
 * `solana_signAndSendTransaction`. Messages and signatures are base58, transactions base64.
 */
export async function connectSolana(
  wallet: SolanaWallet,
  options: ConnectSolanaOptions,
): Promise<Session> {
  const { standard } = wallet;
  const chains = options.chains.filter((chain) => {
    const name = CHAIN_NAMES.get(chain);
    return name !== undefined && standard.chains.includes(name);
  });
  if (chains.length === 0) {
    throw new JabatError("invalid_argument", `${wallet.name} supports none of the chains`);
  }
  let accounts: readonly StandardAccount[] | undefined;
  try {
    const input = options.silent ? { silent: true } : undefined;
    accounts = (await featureOf(standard, "standard:connect")?.connect(input))?.accounts;
  } catch (error) {
    const rpcError = toRpcError(error);
    // The standard defines no error codes, so many wallets only have a message.
    const isRefusal =
      rpcError.code === RpcErrorCode.UserRejected || /reject|declin|denied/i.test(rpcError.message);
    if (!isRefusal) throw rpcError;
    throw new JabatError("rejected", "The wallet rejected the connection", { cause: rpcError });
  }
  const session = new SolanaSession(standard, chains, accounts ?? []);
  if (session.accounts.length === 0) {
    session.close();
    throw new JabatError("rejected", "The wallet shared no accounts");
  }
  return session;
}

class SolanaSession implements Session {
  accounts: readonly string[];
  readonly #wallet: StandardWallet;
  readonly #chains: readonly string[];
  readonly #calls = new PendingCalls();
  readonly #accountHandlers = new Set<(accounts: readonly string[]) => void>();
  readonly #disconnectHandlers = new Set<() => void>();
  readonly #stopListening: (() => void) | undefined;
  #standardAccounts: readonly StandardAccount[];
  #ended = false;

  constructor(
    wallet: StandardWallet,
    chains: readonly string[],
    accounts: readonly StandardAccount[],
  ) {
    this.#wallet = wallet;
    this.#chains = chains;
    this.#standardAccounts = accounts;
    this.accounts = this.#toAccounts(accounts);
    this.#stopListening = featureOf(wallet, "standard:events")?.on("change", ({ accounts }) => {
      if (accounts) this.#changeAccounts(accounts);
    });
  }

  async request(request: WalletRequest, options: RequestOptions = {}): Promise<unknown> {
    const { chainId, method, params } = request;
    const { timeoutMs = DEFAULT_REQUEST_TIMEOUT_MS } = options;
    if (this.#ended) throw new JabatError("disconnected", "The session ended");
    const chain = CHAIN_NAMES.get(chainId);
    if (!chain || !this.#chains.includes(chainId)) {
      throw new RpcError(RpcErrorCode.Unauthorized, `Chain not approved: ${chainId}`);
    }
    const input = isRecord(params) ? params : {};
    const account = this.#accountFor(chain, input.pubkey);
    try {
      return await this.#calls.run(() => this.#sign(method, input, account, chain), timeoutMs);
    } catch (error) {
      throw error instanceof JabatError ? error : toRpcError(error);
    }
  }

  onAccountsChange(handler: (accounts: readonly string[]) => void): () => void {
    this.#accountHandlers.add(handler);
    return () => this.#accountHandlers.delete(handler);
  }

  onDisconnect(handler: () => void): () => void {
    this.#disconnectHandlers.add(handler);
    return () => this.#disconnectHandlers.delete(handler);
  }

  async disconnect(): Promise<void> {
    if (this.#ended) return;
    this.#end();
    await featureOf(this.#wallet, "standard:disconnect")
      ?.disconnect()
      .catch(() => {});
  }

  close(): void {
    this.#disconnectHandlers.clear();
    this.#end();
  }

  async #sign(
    method: string,
    input: Record<string, unknown>,
    account: StandardAccount,
    chain: string,
  ): Promise<unknown> {
    switch (method) {
      case "solana_signMessage": {
        const message = base58.decode(textOf(input, "message"));
        const feature = this.#require("solana:signMessage", method);
        const [output] = await feature.signMessage({ account, message });
        return { signature: base58.encode(resultOf(output).signature) };
      }
      case "solana_signTransaction": {
        const transaction = base64.decode(textOf(input, "transaction"));
        const feature = this.#require("solana:signTransaction", method);
        const [output] = await feature.signTransaction({ account, transaction, chain });
        return { transaction: base64.encode(resultOf(output).signedTransaction) };
      }
      case "solana_signAndSendTransaction": {
        const transaction = base64.decode(textOf(input, "transaction"));
        const { sendOptions } = input;
        const feature = this.#require("solana:signAndSendTransaction", method);
        const [output] = await feature.signAndSendTransaction({
          account,
          transaction,
          chain,
          ...(isRecord(sendOptions) && { options: sendOptions }),
        });
        return { signature: base58.encode(resultOf(output).signature) };
      }
      default:
        throw new RpcError(UNSUPPORTED_METHOD, `Unsupported method: ${method}`);
    }
  }

  #require<Name extends keyof Features>(name: Name, method: string): Features[Name] {
    const feature = featureOf(this.#wallet, name);
    if (feature) return feature;
    throw new RpcError(UNSUPPORTED_METHOD, `${this.#wallet.name} does not support ${method}`);
  }

  #accountFor(chain: string, address: unknown): StandardAccount {
    const account = this.#standardAccounts.find(
      (candidate) =>
        candidate.chains.includes(chain) &&
        (address === undefined || candidate.address === address),
    );
    if (account) return account;
    throw new RpcError(RpcErrorCode.Unauthorized, `Account not approved: ${address}`);
  }

  #changeAccounts(standardAccounts: readonly StandardAccount[]): void {
    const accounts = this.#toAccounts(standardAccounts);
    if (accounts.length === 0) {
      this.#end();
      return;
    }
    this.#standardAccounts = standardAccounts;
    if (accounts.join() === this.accounts.join()) return;
    this.accounts = accounts;
    for (const handler of this.#accountHandlers) handler(accounts);
  }

  #toAccounts(accounts: readonly StandardAccount[]): string[] {
    return this.#chains.flatMap((chain) =>
      accounts
        .filter((account) => account.chains.includes(CHAIN_NAMES.get(chain) ?? ""))
        .map(({ address }) => `${chain}:${address}`),
    );
  }

  #end(): void {
    if (this.#ended) return;
    this.#ended = true;
    this.#stopListening?.();
    this.#calls.abandon(new JabatError("disconnected", "The session ended"));
    for (const handler of this.#disconnectHandlers) handler();
    this.#disconnectHandlers.clear();
    this.#accountHandlers.clear();
  }
}

function textOf(input: Record<string, unknown>, name: string): string {
  const value = input[name];
  if (typeof value === "string") return value;
  throw new RpcError(RpcErrorCode.InvalidParams, `${name} must be a string`);
}

function resultOf<T>(output: T | undefined): T {
  if (output) return output;
  throw new RpcError(RpcErrorCode.Internal, "The wallet returned nothing");
}
