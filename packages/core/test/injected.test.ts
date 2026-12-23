// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { connectInjected, type InjectedWallet, watchInjectedWallets } from "../src/index.ts";

const addressA = "0x1111111111111111111111111111111111111111";
const addressB = "0x2222222222222222222222222222222222222222";
const chains = ["eip155:1", "eip155:10", "solana:mainnet"];

/** A minimal extension wallet with one active chain, like the real ones. */
class FakeProvider {
  chainId = "0x1";
  accounts: string[] = [addressA];
  readonly log: string[] = [];
  readonly #handlers = new Set<(value: unknown) => void>();

  async request({ method, params }: { method: string; params?: unknown }): Promise<unknown> {
    switch (method) {
      case "eth_requestAccounts":
        return this.accounts;
      case "eth_chainId":
        return this.chainId;
      case "wallet_switchEthereumChain":
        this.chainId = (params as [{ chainId: string }])[0].chainId;
        return null;
      case "refuse":
        throw { code: 4001, message: "User said no" };
      case "hang":
        return new Promise(() => {});
      default:
        await new Promise((resolve) => setTimeout(resolve, 5));
        this.log.push(`${method} on ${this.chainId}`);
        return "ok";
    }
  }

  on(_event: string, handler: (value: unknown) => void): void {
    this.#handlers.add(handler);
  }

  removeListener(_event: string, handler: (value: unknown) => void): void {
    this.#handlers.delete(handler);
  }

  switchAccounts(accounts: string[]): void {
    for (const handler of this.#handlers) handler(accounts);
  }

  get listeners(): number {
    return this.#handlers.size;
  }
}

const walletWith = (provider: FakeProvider): InjectedWallet => ({
  id: "1",
  name: "Fake",
  rdns: "example.fake",
  icon: null,
  provider,
});

describe("watchInjectedWallets", () => {
  let stopAnnouncing = () => {};

  function install(detail: unknown): void {
    const announce = () =>
      window.dispatchEvent(new CustomEvent("eip6963:announceProvider", { detail }));
    window.addEventListener("eip6963:requestProvider", announce);
    const previous = stopAnnouncing;
    stopAnnouncing = () => {
      previous();
      window.removeEventListener("eip6963:requestProvider", announce);
    };
  }

  afterEach(() => {
    stopAnnouncing();
    stopAnnouncing = () => {};
  });

  it("finds each wallet once and ignores malformed announcements", () => {
    const provider = new FakeProvider();
    const icon = "data:image/svg+xml,<svg/>";
    install({ info: { uuid: "a", name: "A", rdns: "example.a", icon }, provider });
    install({
      info: { uuid: "b", name: "B", rdns: "example.b", icon: "https://b/x.png" },
      provider,
    });
    install({ info: { uuid: "c", name: "C", rdns: "example.c" }, provider: {} });
    install(null);
    const onChange = vi.fn();
    const stop = watchInjectedWallets(onChange);
    window.dispatchEvent(new Event("eip6963:requestProvider"));
    expect(onChange).toHaveBeenCalledTimes(2);
    expect(onChange).toHaveBeenLastCalledWith([
      expect.objectContaining({ id: "a", name: "A", icon }),
      expect.objectContaining({ id: "b", name: "B", icon: null }),
    ]);
    stop();
  });
});

describe("window.ethereum", () => {
  afterEach(() => {
    delete (window as { ethereum?: unknown }).ethereum;
  });

  it("stands in for wallets that do not announce themselves, until one does", () => {
    const legacy = new FakeProvider();
    (window as { ethereum?: unknown }).ethereum = legacy;
    const onChange = vi.fn();
    const stop = watchInjectedWallets(onChange);
    expect(onChange).toHaveBeenCalledExactlyOnceWith([
      expect.objectContaining({ name: "Browser wallet", rdns: "", provider: legacy }),
    ]);
    const detail = { info: { uuid: "a", name: "A", rdns: "example.a" }, provider: legacy };
    window.dispatchEvent(new CustomEvent("eip6963:announceProvider", { detail }));
    expect(onChange).toHaveBeenLastCalledWith([expect.objectContaining({ name: "A" })]);
    stop();
  });
});

describe("connectInjected", () => {
  it("offers the accounts on every requested eip155 chain", async () => {
    const session = await connectInjected(walletWith(new FakeProvider()), { chains });
    expect(session.accounts).toEqual([`eip155:1:${addressA}`, `eip155:10:${addressA}`]);
  });

  it("reports a refusal and a missing eip155 chain", async () => {
    const refusing = new FakeProvider();
    refusing.request = () => Promise.reject({ code: 4001, message: "User said no" });
    await expect(connectInjected(walletWith(refusing), { chains })).rejects.toMatchObject({
      code: "rejected",
    });
    await expect(
      connectInjected(walletWith(new FakeProvider()), { chains: ["solana:mainnet"] }),
    ).rejects.toMatchObject({ code: "invalid_argument" });
  });

  it("reconnects silently only while the user still allows it", async () => {
    const provider = new FakeProvider();
    const methods: string[] = [];
    const wallet = walletWith(provider);
    const request = provider.request.bind(provider);
    provider.request = (args) => {
      methods.push(args.method);
      return args.method === "eth_accounts" ? Promise.resolve(provider.accounts) : request(args);
    };
    const session = await connectInjected(wallet, { chains, silent: true });
    expect(session.accounts).toContain(`eip155:1:${addressA}`);
    provider.accounts = [];
    await expect(connectInjected(wallet, { chains, silent: true })).rejects.toMatchObject({
      code: "rejected",
    });
    expect(methods).toEqual(["eth_accounts", "eth_accounts"]);
  });

  it("asks what the wallet can do without a switch, and without waiting for the user", async () => {
    const provider = new FakeProvider();
    const session = await connectInjected(walletWith(provider), { chains });
    void session.request({ chainId: "eip155:1", method: "hang" }).catch(() => {});
    for (const method of ["wallet_getCapabilities", "wallet_getCallsStatus"]) {
      await expect(session.request({ chainId: "eip155:10", method })).resolves.toBe("ok");
    }
    expect(provider.log).toEqual(["wallet_getCapabilities on 0x1", "wallet_getCallsStatus on 0x1"]);
    session.close();
  });

  it("runs concurrent requests on the chain each one asked for", async () => {
    const provider = new FakeProvider();
    const session = await connectInjected(walletWith(provider), { chains });
    await Promise.all([
      session.request({ chainId: "eip155:1", method: "first" }),
      session.request({ chainId: "eip155:10", method: "second" }),
      session.request({ chainId: "eip155:1", method: "third" }),
    ]);
    expect(provider.log).toEqual(["first on 0x1", "second on 0xa", "third on 0x1"]);
  });

  it("turns provider errors into RpcError and keeps working afterwards", async () => {
    const session = await connectInjected(walletWith(new FakeProvider()), { chains });
    const ask = (method: string, timeoutMs?: number) =>
      session.request({ chainId: "eip155:1", method }, timeoutMs ? { timeoutMs } : {});
    await expect(ask("refuse")).rejects.toMatchObject({ name: "RpcError", code: 4001 });
    await expect(ask("hang", 10)).rejects.toMatchObject({ code: "timeout" });
    await expect(session.request({ chainId: "eip155:5", method: "any" })).rejects.toMatchObject({
      code: 4100,
    });
    await expect(ask("any")).resolves.toBe("ok");
  });

  it("follows account changes and ends when no account is left", async () => {
    const provider = new FakeProvider();
    const session = await connectInjected(walletWith(provider), { chains: ["eip155:1"] });
    const onAccountsChange = vi.fn();
    const onDisconnect = vi.fn();
    session.onAccountsChange(onAccountsChange);
    session.onDisconnect(onDisconnect);
    provider.switchAccounts([addressA]);
    expect(onAccountsChange).not.toHaveBeenCalled();
    provider.switchAccounts([addressB]);
    expect(onAccountsChange).toHaveBeenCalledExactlyOnceWith([`eip155:1:${addressB}`]);
    expect(session.accounts).toEqual([`eip155:1:${addressB}`]);
    const open = expect(
      session.request({ chainId: "eip155:1", method: "hang" }),
    ).rejects.toMatchObject({ code: "disconnected" });
    await Promise.resolve();
    provider.switchAccounts([]);
    await open;
    expect(onDisconnect).toHaveBeenCalledOnce();
    expect(provider.listeners).toBe(0);
  });
});
