import type { Eip1193Provider } from "@jabat/core";

type Handler = (value: unknown) => void;

/** An Ethereum extension that has a network of its own, like a real one. */
export class FakeExtension {
  chainId = 1;
  accounts: readonly string[];
  readonly known: Set<number> = new Set([1, 10]);
  readonly handlers: Map<string, Handler> = new Map();
  readonly calls: { method: string; params?: unknown }[] = [];
  refuses = false;
  /** What it can do, or nothing if it does not know the question. */
  capabilities: unknown = undefined;
  /** Answers all other requests. */
  answer: (method: string, params: unknown) => unknown = () => "signed";

  constructor(accounts: readonly string[]) {
    this.accounts = accounts;
  }

  readonly provider: Eip1193Provider = {
    on: (event, handler) => void this.handlers.set(event, handler),
    removeListener: (event) => void this.handlers.delete(event),
    request: async (call) => {
      this.calls.push(call);
      const [param] = (call.params ?? []) as { chainId: string }[];
      switch (call.method) {
        case "eth_chainId":
          return `0x${this.chainId.toString(16)}`;
        case "eth_accounts":
        case "eth_requestAccounts":
          return this.accounts;
        case "wallet_addEthereumChain":
          this.known.add(Number(param?.chainId));
          return null;
        case "wallet_getCapabilities":
          if (!this.capabilities) throw { code: 4200, message: "Unsupported" };
          return this.capabilities;
        case "wallet_switchEthereumChain":
          if (this.refuses) throw { code: 4001, message: "User rejected" };
          if (!this.known.has(Number(param?.chainId))) throw { code: 4902, message: "Unknown" };
          this.pick(Number(param?.chainId));
          return null;
        default:
          return this.answer(call.method, call.params);
      }
    },
  };

  /** What happens when the user picks a network in the extension. */
  pick(chainId: number): void {
    this.chainId = chainId;
    this.handlers.get("chainChanged")?.(`0x${chainId.toString(16)}`);
  }

  /** What happens when the user switches to other accounts in the extension. */
  share(accounts: readonly string[]): void {
    this.accounts = accounts;
    this.handlers.get("accountsChanged")?.(accounts);
  }

  install(): () => void {
    const detail = { info: { uuid: "x", name: "Fox", rdns: "fox" }, provider: this.provider };
    const announce = () =>
      window.dispatchEvent(new CustomEvent("eip6963:announceProvider", { detail }));
    window.addEventListener("eip6963:requestProvider", announce);
    return () => window.removeEventListener("eip6963:requestProvider", announce);
  }
}
