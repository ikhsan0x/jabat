// @vitest-environment jsdom
import { ed25519 } from "@noble/curves/ed25519.js";
import { base58, base64 } from "@scure/base";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  connectExtension,
  connectSolana,
  type SolanaWallet,
  type StandardAccount,
  watchExtensions,
  watchSolanaWallets,
} from "../src/index.ts";

const MAINNET = "solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp";
const DEVNET = "solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1";

/** A wallet like the ones that implement the Wallet Standard, with keys that really sign. */
class FakeWallet {
  readonly keys = [ed25519.keygen(), ed25519.keygen()];
  readonly accounts: StandardAccount[] = [];
  readonly version = "1.0.0";
  readonly icon = "data:image/svg+xml,<svg/>";
  readonly chains = ["solana:mainnet", "solana:devnet"];
  readonly name: string;
  readonly disconnect = vi.fn(async () => {});
  isAllowed = false;
  refuseWith: Error | undefined;
  changeAccounts: (accounts: StandardAccount[]) => void = () => {};

  constructor(name = "Fake") {
    this.name = name;
  }

  account(index: number, chains = this.chains): StandardAccount {
    return { address: base58.encode(this.keys[index]?.publicKey ?? new Uint8Array()), chains };
  }

  #sign(account: StandardAccount, message: Uint8Array): Uint8Array {
    const key = this.keys.find(({ publicKey }) => base58.encode(publicKey) === account.address);
    if (!key) throw new Error("Unknown account");
    return ed25519.sign(message, key.secretKey);
  }

  readonly features: Record<string, unknown> = {
    "standard:connect": {
      connect: async ({ silent = false } = {}) => {
        if (this.refuseWith) throw this.refuseWith;
        if (!silent) this.isAllowed = true;
        return { accounts: this.isAllowed ? [this.account(0), this.account(1)] : [] };
      },
    },
    "standard:disconnect": { disconnect: this.disconnect },
    "standard:events": {
      on: (_event: "change", listener: (change: { accounts: StandardAccount[] }) => void) => {
        this.changeAccounts = (accounts) => listener({ accounts });
        return () => {
          this.changeAccounts = () => {};
        };
      },
    },
    "solana:signMessage": {
      signMessage: async (input: { account: StandardAccount; message: Uint8Array }) => [
        { signedMessage: input.message, signature: this.#sign(input.account, input.message) },
      ],
    },
    "solana:signTransaction": {
      signTransaction: async (input: { transaction: Uint8Array; chain: string }) => [
        { signedTransaction: new Uint8Array([...input.transaction, input.chain.length]) },
      ],
    },
  };
}

const asWallet = (standard: FakeWallet): SolanaWallet => ({
  id: `solana:${standard.name}`,
  name: standard.name,
  icon: null,
  standard,
});

describe("watchSolanaWallets", () => {
  const cleanups: (() => void)[] = [];
  afterEach(() => {
    for (const cleanup of cleanups.splice(0)) cleanup();
  });

  /** Registers like the published wallets do: at once, and again when an app gets ready. */
  function install(wallet: unknown): { uninstall: () => void } {
    let uninstall = () => {};
    const callback = ({ register }: { register: (wallet: unknown) => () => void }) => {
      uninstall = register(wallet);
    };
    const onReady = (event: Event) => callback((event as CustomEvent).detail);
    window.addEventListener("wallet-standard:app-ready", onReady);
    window.dispatchEvent(new CustomEvent("wallet-standard:register-wallet", { detail: callback }));
    cleanups.push(() => window.removeEventListener("wallet-standard:app-ready", onReady));
    return { uninstall: () => uninstall() };
  }

  it("finds wallets that load before and after the app, once each", () => {
    install(new FakeWallet("Early"));
    install({ name: "Sui only", chains: ["sui:mainnet"], features: { "standard:connect": {} } });
    install({ name: "Broken" });
    install(null);
    const onChange = vi.fn();
    cleanups.push(watchSolanaWallets(onChange));
    const late = install(new FakeWallet("Late"));
    install(new FakeWallet("Late"));
    const names = () => onChange.mock.lastCall?.[0].map(({ name }: SolanaWallet) => name);
    expect(names()).toEqual(["Early", "Late"]);
    expect(onChange).toHaveBeenCalledTimes(2);
    late.uninstall();
    expect(names()).toEqual(["Early"]);
  });

  it("is used only by apps that ask for the chain", () => {
    install(new FakeWallet("Solana"));
    const announce = () =>
      window.dispatchEvent(
        new CustomEvent("eip6963:announceProvider", {
          detail: {
            info: { uuid: "1", name: "Ethereum", rdns: "example.eth" },
            provider: { request: async () => [] },
          },
        }),
      );
    window.addEventListener("eip6963:requestProvider", announce);
    cleanups.push(() => window.removeEventListener("eip6963:requestProvider", announce));
    const found = (chains: string[]) => {
      const onChange = vi.fn();
      cleanups.push(watchExtensions(chains, onChange));
      return onChange.mock.lastCall?.[0].map(({ name }: { name: string }) => name);
    };
    expect(found([MAINNET])).toEqual(["Solana"]);
    expect(found(["eip155:1"])).toEqual(["Ethereum"]);
    expect(found(["eip155:1", MAINNET])).toEqual(["Ethereum", "Solana"]);
    expect(found(["cosmos:hub"])).toBeUndefined();
  });
});

describe("connectSolana", () => {
  const message = new TextEncoder().encode("Hello");
  const signMessage = { chainId: MAINNET, method: "solana_signMessage" };

  it("offers the accounts under their CAIP ids", async () => {
    const wallet = new FakeWallet();
    const session = await connectExtension(asWallet(wallet), {
      chains: ["eip155:1", MAINNET, DEVNET],
    });
    const addresses = [wallet.account(0).address, wallet.account(1).address];
    expect(session.accounts).toEqual([
      ...addresses.map((address) => `${MAINNET}:${address}`),
      ...addresses.map((address) => `${DEVNET}:${address}`),
    ]);
  });

  it("signs messages with the account that was asked for", async () => {
    const wallet = new FakeWallet();
    const session = await connectSolana(asWallet(wallet), { chains: [MAINNET] });
    for (const index of [0, 1]) {
      const pubkey = wallet.account(index).address;
      const params = { message: base58.encode(message), pubkey };
      const answer = (await session.request({ ...signMessage, params })) as { signature: string };
      expect(ed25519.verify(base58.decode(answer.signature), message, base58.decode(pubkey))).toBe(
        true,
      );
    }
  });

  it("signs transactions on the right chain", async () => {
    const session = await connectSolana(asWallet(new FakeWallet()), { chains: [MAINNET, DEVNET] });
    const sign = (chainId: string) =>
      session.request({
        chainId,
        method: "solana_signTransaction",
        params: { transaction: base64.encode(new Uint8Array([1, 2])) },
      });
    const signed = (chain: string) => ({
      transaction: base64.encode(new Uint8Array([1, 2, chain.length])),
    });
    await expect(sign(MAINNET)).resolves.toEqual(signed("solana:mainnet"));
    await expect(sign(DEVNET)).resolves.toEqual(signed("solana:devnet"));
  });

  it("explains what it cannot do", async () => {
    const session = await connectSolana(asWallet(new FakeWallet()), { chains: [MAINNET] });
    const params = { message: base58.encode(message) };
    const failure = (request: object) =>
      session.request({ ...signMessage, params, ...request }).catch(({ code }) => code);
    expect(await failure({ chainId: DEVNET })).toBe(4100);
    expect(await failure({ params: { ...params, pubkey: "unknown" } })).toBe(4100);
    expect(await failure({ params: { message: 5 } })).toBe(-32602);
    expect(
      await failure({ method: "solana_signAndSendTransaction", params: { transaction: "" } }),
    ).toBe(4200);
    expect(await failure({ method: "eth_sign" })).toBe(4200);
    await expect(
      connectSolana(asWallet(new FakeWallet()), { chains: ["eip155:1"] }),
    ).rejects.toMatchObject({ code: "invalid_argument" });
  });

  it("reports a refusal, with or without an error code", async () => {
    const wallet = new FakeWallet();
    wallet.refuseWith = new Error("User rejected the request.");
    await expect(connectSolana(asWallet(wallet), { chains: [MAINNET] })).rejects.toMatchObject({
      code: "rejected",
    });
    wallet.refuseWith = new Error("Extension crashed");
    await expect(connectSolana(asWallet(wallet), { chains: [MAINNET] })).rejects.toMatchObject({
      name: "RpcError",
    });
  });

  it("reconnects silently only while the user still allows it", async () => {
    const wallet = new FakeWallet();
    const options = { chains: [MAINNET], silent: true };
    await expect(connectSolana(asWallet(wallet), options)).rejects.toMatchObject({
      code: "rejected",
    });
    wallet.isAllowed = true;
    await expect(connectSolana(asWallet(wallet), options)).resolves.toBeDefined();
  });

  it("follows account changes, and ends when no account is left", async () => {
    const wallet = new FakeWallet();
    const session = await connectSolana(asWallet(wallet), { chains: [MAINNET] });
    const onAccountsChange = vi.fn();
    const onDisconnect = vi.fn();
    session.onAccountsChange(onAccountsChange);
    session.onDisconnect(onDisconnect);
    wallet.changeAccounts([wallet.account(1)]);
    expect(onAccountsChange).toHaveBeenCalledExactlyOnceWith([
      `${MAINNET}:${wallet.account(1).address}`,
    ]);
    // Accounts on other chains do not count.
    wallet.changeAccounts([wallet.account(1, ["solana:devnet"])]);
    expect(onDisconnect).toHaveBeenCalledOnce();
    await expect(session.request(signMessage)).rejects.toMatchObject({ code: "disconnected" });
  });

  it("tells the wallet when the user disconnects, but not when the page closes", async () => {
    const wallet = new FakeWallet();
    const connect = () => connectSolana(asWallet(wallet), { chains: [MAINNET] });
    (await connect()).close();
    expect(wallet.disconnect).not.toHaveBeenCalled();
    await (await connect()).disconnect();
    expect(wallet.disconnect).toHaveBeenCalledOnce();
  });
});
