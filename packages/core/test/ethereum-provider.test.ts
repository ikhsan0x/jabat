import { describe, expect, it, vi } from "vitest";
import { createEthereumProvider, type Session } from "../src/index.ts";

const address = "0x1111111111111111111111111111111111111111";
const other = "0x2222222222222222222222222222222222222222";

function fakeSession(accounts: string[]) {
  let changeAccounts: (accounts: readonly string[]) => void = () => {};
  let end = () => {};
  const session = {
    accounts,
    request: vi.fn(async () => "answer"),
    onAccountsChange: (handler: typeof changeAccounts) => {
      changeAccounts = handler;
      return () => {};
    },
    onDisconnect: (handler: () => void) => {
      end = handler;
      return () => {};
    },
    disconnect: async () => {},
    close: () => {},
  } satisfies Session;
  return {
    session,
    switchAccounts: (next: string[]) => {
      session.accounts = next;
      changeAccounts(next);
    },
    end: () => end(),
  };
}

const accounts = [`eip155:1:${address}`, `eip155:1:${other}`, `eip155:10:${address}`];

describe("createEthereumProvider", () => {
  it("answers questions about accounts and chains without the wallet", async () => {
    const { session } = fakeSession(["solana:mainnet:abc", ...accounts]);
    const provider = createEthereumProvider(session);
    expect(await provider.request({ method: "eth_chainId" })).toBe("0x1");
    expect(await provider.request({ method: "net_version" })).toBe("1");
    expect(await provider.request({ method: "eth_accounts" })).toEqual([address, other]);
    expect(await provider.request({ method: "eth_requestAccounts" })).toEqual([address, other]);
    expect(session.request).not.toHaveBeenCalled();
  });

  it("sends everything else to the wallet, on the active chain", async () => {
    const { session } = fakeSession(accounts);
    const provider = createEthereumProvider(session, { chainId: 10 });
    const params = ["0x00", address];
    expect(await provider.request({ method: "personal_sign", params })).toBe("answer");
    expect(session.request).toHaveBeenCalledExactlyOnceWith({
      chainId: "eip155:10",
      method: "personal_sign",
      params,
    });
  });

  it("switches only to chains the user approved", async () => {
    const { session } = fakeSession(accounts);
    const provider = createEthereumProvider(session);
    const onChainChanged = vi.fn();
    provider.on("chainChanged", onChainChanged);
    const switchTo = (chainId: string) =>
      provider.request({ method: "wallet_switchEthereumChain", params: [{ chainId }] });
    await expect(switchTo("0x89")).rejects.toMatchObject({ code: 4902 });
    await expect(switchTo("0xa")).resolves.toBeNull();
    await switchTo("0xa");
    expect(onChainChanged).toHaveBeenCalledExactlyOnceWith("0xa");
    expect(await provider.request({ method: "eth_accounts" })).toEqual([address]);
    provider.removeListener("chainChanged", onChainChanged);
    await switchTo("0x1");
    expect(onChainChanged).toHaveBeenCalledOnce();
  });

  it("reports other accounts and the end of the session", () => {
    const { session, switchAccounts, end } = fakeSession(accounts);
    const provider = createEthereumProvider(session);
    const onAccountsChanged = vi.fn();
    const onDisconnect = vi.fn();
    provider.on("accountsChanged", onAccountsChanged);
    provider.on("disconnect", onDisconnect);
    switchAccounts([`eip155:1:${other}`]);
    expect(onAccountsChanged).toHaveBeenCalledExactlyOnceWith([other]);
    end();
    expect(onDisconnect).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ code: 4900 }));
  });

  it("needs an account on an eip155 chain", () => {
    expect(() => createEthereumProvider(fakeSession(["solana:mainnet:abc"]).session)).toThrow(
      "eip155",
    );
  });
});
