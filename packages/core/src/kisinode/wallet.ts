import { createCallsId, parseCallsId } from "../calls.ts";
import { RpcError, RpcErrorCode } from "../errors.ts";
import type { Eip1193Provider, InjectedWallet } from "../injected.ts";
import { askNode, NodeError } from "../node-rpc.ts";
import { isRecord } from "../protocol.ts";
import { KISINODE_CHAIN_ID } from "./address.ts";
import { WalletWindow } from "./wallet-window.ts";

export interface KisinodeWalletOptions {
  /** The website of the wallet, without a slash at the end. Defaults to the public one. */
  readonly url?: string;
  /** Answers what only reads the network. Defaults to the public endpoint. */
  readonly rpcUrl?: string;
}

const PUBLIC_WALLET = "https://kisinode.kevincode.space";
const PUBLIC_RPC = "https://rpc.kevincode.space";
/** What the wallet calls itself when a website announces it through EIP-6963. */
const RDNS = "space.kevincode.kisinode";
const ICON = `data:image/svg+xml,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><circle cx="256" cy="256" r="256" fill="#6C5CFF"/><path d="M234 80.5 234 431.5 93 350.1 93 161.9ZM278 217.9 278 80.5 397 149.2ZM300 256 419 187.3 419 324.7ZM278 294.1 397 362.8 278 431.5Z" fill="#fff" stroke="#fff" stroke-width="10" stroke-linejoin="round"/></svg>',
)}`;

/** Remembers which account the user has connected, like an extension does. */
const STORAGE_KEY = "jabat.kisinode";
const CHAIN_ID = Number(KISINODE_CHAIN_ID.slice("eip155:".length));
const HEX_CHAIN_ID = `0x${CHAIN_ID.toString(16)}`;
/** The network takes no more in one transaction. */
const MAX_CALLS = 16;

const UNSUPPORTED = 4200;
/** Codes of EIP-3326 and ERC-5792. */
const UNKNOWN_CHAIN = 4902;
const BATCH_TOO_LARGE = 5740;

/**
 * Returns the wallet of Kisinode, for `connectInjected`, or for any library that takes an EIP-1193
 * provider. {@link watchExtensions} finds it by itself.
 *
 * The wallet is a website, so there is nothing to install. It opens in a window for every request,
 * and browsers allow that only right after a click.
 */
export function createKisinodeWallet(options: KisinodeWalletOptions = {}): InjectedWallet {
  const { url = PUBLIC_WALLET, rpcUrl = PUBLIC_RPC } = options;
  const provider = new KisinodeProvider(new WalletWindow(url), rpcUrl);
  return { id: RDNS, name: "Kisinode", rdns: RDNS, icon: ICON, provider };
}

class KisinodeProvider implements Eip1193Provider {
  readonly isKisinode = true;
  readonly #window: WalletWindow;
  readonly #rpcUrl: string;
  readonly #handlers = new Set<(accounts: unknown) => void>();

  constructor(window: WalletWindow, rpcUrl: string) {
    this.#window = window;
    this.#rpcUrl = rpcUrl;
  }

  // An arrow function, because some libraries take it off the object.
  readonly request = async (args: { method: string; params?: unknown }): Promise<unknown> => {
    const { method } = args;
    const params: readonly unknown[] = Array.isArray(args.params) ? args.params : [];
    const [first, second] = params;
    switch (method) {
      case "eth_chainId":
        return HEX_CHAIN_ID;
      case "net_version":
        return String(CHAIN_ID);
      case "eth_accounts":
        return readAccounts();
      case "eth_requestAccounts":
        return this.#connect();
      case "wallet_revokePermissions":
        this.#remember(null);
        return null;
      case "wallet_switchEthereumChain":
      case "wallet_addEthereumChain":
        if (isRecord(first) && Number(first.chainId) === CHAIN_ID) return null;
        throw new RpcError(UNKNOWN_CHAIN, "This wallet knows only Kisinode");
      case "wallet_getCapabilities":
        return { [HEX_CHAIN_ID]: { atomic: { status: "supported" } } };
      case "eth_sendTransaction":
        return this.#send(first, [first]);
      case "wallet_sendCalls": {
        const calls = isRecord(first) && Array.isArray(first.calls) ? first.calls : [];
        // All calls are one transaction, so anyone can follow it with the id.
        return { id: createCallsId(KISINODE_CHAIN_ID, [await this.#send(first, calls)]) };
      }
      case "wallet_getCallsStatus":
        return this.#readCallsStatus(String(first));
      case "personal_sign":
        return this.#ask("signMessage", { from: second, message: first });
      case "eth_signTypedData_v4": {
        const data = typeof second === "string" ? second : JSON.stringify(second);
        return this.#ask("signTypedData", { from: first, data });
      }
      default:
        if (/^(?:wallet_|eth_(?:sign|send))/.test(method)) {
          throw new RpcError(UNSUPPORTED, `The Kisinode wallet does not support ${method}`);
        }
        return this.#read(method, params);
    }
  };

  on(event: string, handler: (value: unknown) => void): void {
    // The network never changes, so there is nothing else to tell.
    if (event === "accountsChanged") this.#handlers.add(handler);
  }

  removeListener(_event: string, handler: (value: unknown) => void): void {
    this.#handlers.delete(handler);
  }

  async #connect(): Promise<readonly string[]> {
    const answer = await this.#ask("connect");
    const account = isRecord(answer) ? String(answer.account).toLowerCase() : "";
    if (!isAddress(account)) {
      throw new RpcError(RpcErrorCode.Internal, "The wallet shared no account");
    }
    this.#remember(account);
    return [account];
  }

  async #send(batch: unknown, calls: readonly unknown[]): Promise<string> {
    if (calls.length > MAX_CALLS) {
      throw new RpcError(BATCH_TOO_LARGE, `Kisinode takes ${MAX_CALLS} calls at once at most`);
    }
    const steps = calls.map((call) => {
      const { to, value = "0x0", data, input } = isRecord(call) ? call : {};
      if (typeof to !== "string") {
        const message = "Websites cannot create contracts on Kisinode. The wallet itself can";
        throw new RpcError(UNSUPPORTED, message);
      }
      return { to, value, data: data ?? input ?? "0x" };
    });
    if (!isRecord(batch) || steps.length === 0) {
      throw new RpcError(RpcErrorCode.InvalidParams, "There is nothing to send");
    }
    const [account] = readAccounts();
    return String(await this.#ask("send", { from: batch.from ?? account, calls: steps }));
  }

  async #ask(method: string, params?: object): Promise<unknown> {
    try {
      return await this.#window.ask(method, params);
    } catch (error) {
      // The user has disconnected this website in the wallet, or has another wallet now.
      const isGone = error instanceof RpcError && error.code === RpcErrorCode.Unauthorized;
      if (isGone) this.#remember(null);
      throw error;
    }
  }

  async #read(method: string, params: readonly unknown[]): Promise<unknown> {
    try {
      return await askNode(this.#rpcUrl, method, params);
    } catch (error) {
      if (error instanceof NodeError) throw new RpcError(error.code, error.message);
      throw new RpcError(RpcErrorCode.Internal, "Kisinode could not be reached");
    }
  }

  /** Answers as ERC-5792 describes it. */
  async #readCallsStatus(id: string): Promise<object> {
    const [hash] = parseCallsId(id) ?? [];
    if (!hash) throw new RpcError(RpcErrorCode.InvalidParams, "This batch is not from here");
    const receipt = await this.#read("eth_getTransactionReceipt", [hash]);
    const about = { version: "2.0.0", id, chainId: HEX_CHAIN_ID, atomic: true };
    if (!isRecord(receipt)) return { ...about, status: 100 };
    return { ...about, status: Number(receipt.status) === 1 ? 200 : 500, receipts: [receipt] };
  }

  #remember(account: string | null): void {
    if (account === (readAccounts()[0] ?? null)) return;
    try {
      if (account) localStorage.setItem(STORAGE_KEY, account);
      else localStorage.removeItem(STORAGE_KEY);
    } catch {
      // The connection still works, but will not survive a reload.
    }
    for (const handler of this.#handlers) handler(account ? [account] : []);
  }
}

function readAccounts(): readonly string[] {
  try {
    const account = localStorage.getItem(STORAGE_KEY) ?? "";
    return isAddress(account) ? [account] : [];
  } catch {
    return [];
  }
}

function isAddress(value: string): boolean {
  return /^0x[0-9a-f]{40}$/.test(value);
}
