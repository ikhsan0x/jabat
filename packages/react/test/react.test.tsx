// @vitest-environment jsdom
import { openPairing } from "@jabat/core";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { type ReactElement, StrictMode } from "react";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRelay } from "../../core/test/memory-relay.ts";
import { ConnectButton, type JabatConfig, JabatProvider, useJabat } from "../src/index.ts";
import { catalog } from "../src/wallets/catalog.ts";

const address = "0x1111111111111111111111111111111111111111";
const account = `eip155:1:${address}`;

let relay: MemoryRelay;
let config: JabatConfig;
let latest: ReturnType<typeof useJabat>;

/** Shows the hook's latest result to the tests. */
function Probe(): null {
  latest = useJabat();
  return null;
}

const App = (): ReactElement => (
  <StrictMode>
    <JabatProvider config={config}>
      <ConnectButton />
      <Probe />
    </JabatProvider>
  </StrictMode>
);

beforeEach(() => {
  // jsdom does not implement modal dialogs.
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function () {
    this.open = false;
  };
  relay = new MemoryRelay();
  localStorage.clear();
  config = {
    relayUrl: "wss://relay.example",
    metadata: { name: "Example", url: "https://app.example" },
    chains: ["eip155:1"],
    connectTransport: relay.connect,
  };
});

afterEach(cleanup);

async function openModal(): Promise<string> {
  fireEvent.click(screen.getByRole("button", { name: "Connect wallet" }));
  await screen.findByRole("img", { name: /QR code/ });
  if (!latest.uri) throw new Error("There is a QR code, but no URI");
  return latest.uri;
}

const scan = (uri: string) => openPairing(uri, { connectTransport: relay.connect });

describe("pairing by QR code", () => {
  it("connects, shows the account and disconnects", async () => {
    render(<App />);
    const proposal = await scan(await openModal());
    const wallet = await proposal.approve({ accounts: [account], onRequest: () => "signed" });
    const onDisconnect = vi.fn();
    wallet.onDisconnect(onDisconnect);

    const accountButton = await screen.findByRole("button", {
      name: `Connected account ${address}`,
    });
    expect(screen.queryByRole("dialog")).toBeNull();
    fireEvent.click(accountButton);
    expect(latest.accounts).toEqual([account]);
    expect(relay.connections).toBe(2);
    await expect(
      latest.session?.request({ chainId: "eip155:1", method: "personal_sign" }),
    ).resolves.toBe("signed");

    fireEvent.click(screen.getByRole("button", { name: "Disconnect" }));
    expect(screen.getByRole("button", { name: "Connect wallet" })).toBeDefined();
    expect(screen.queryByRole("dialog")).toBeNull();
    await waitFor(() => expect(onDisconnect).toHaveBeenCalledOnce());
    expect(relay.connections).toBe(0);
  });

  it("explains a rejection and offers a fresh code", async () => {
    render(<App />);
    const uri = await openModal();
    await (await scan(uri)).reject();
    expect((await screen.findByRole("alert")).textContent).toContain("declined");
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await screen.findByRole("img", { name: /QR code/ });
    expect(latest.uri).not.toBe(uri);
  });

  it("cancels the pairing when the modal closes", async () => {
    render(<App />);
    const uri = await openModal();
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(latest.status).toBe("disconnected");
    await waitFor(() => expect(relay.connections).toBe(0));
    await expect(scan(uri)).rejects.toMatchObject({ code: "expired" });
  });

  it("notices when the wallet disconnects", async () => {
    render(<App />);
    const proposal = await scan(await openModal());
    const wallet = await proposal.approve({ accounts: [account], onRequest: () => null });
    await waitFor(() => expect(latest.status).toBe("connected"));
    await act(() => wallet.disconnect());
    await waitFor(() => expect(latest.status).toBe("disconnected"));
    expect(latest.error).toBeNull();
  });

  it("cancels the pairing when the provider unmounts", async () => {
    const { unmount } = render(<App />);
    await openModal();
    unmount();
    await waitFor(() => expect(relay.connections).toBe(0));
  });

  it("explains that the relay cannot be reached", async () => {
    config = { ...config, connectTransport: () => Promise.reject(new Error("offline")) };
    render(<App />);
    fireEvent.click(screen.getByRole("button", { name: "Connect wallet" }));
    expect(await screen.findByRole("alert")).toBeDefined();
  });
});

describe("after a reload", () => {
  async function connectAndLeave() {
    const { unmount } = render(<App />);
    const proposal = await scan(await openModal());
    const wallet = await proposal.approve({ accounts: [account], onRequest: () => "signed" });
    await waitFor(() => expect(latest.status).toBe("connected"));
    unmount();
    await waitFor(() => expect(relay.connections).toBe(1));
    return wallet;
  }

  it("is still connected, and can still sign", async () => {
    await connectAndLeave();
    render(<App />);
    expect(screen.getByRole("button", { name: `Connected account ${address}` })).toBeDefined();
    expect(latest.accounts).toEqual([account]);
    await expect(
      latest.session?.request({ chainId: "eip155:1", method: "personal_sign" }),
    ).resolves.toBe("signed");
  });

  it("notices that the wallet disconnected in the meantime, and forgets the session", async () => {
    const wallet = await connectAndLeave();
    await wallet.disconnect();
    const { unmount } = render(<App />);
    await waitFor(() => expect(latest.status).toBe("disconnected"));
    unmount();
    render(<App />);
    expect(latest.status).toBe("disconnected");
  });

  it("is disconnected if the user disconnected, or if nothing may be stored", async () => {
    await connectAndLeave();
    const { unmount } = render(<App />);
    act(() => latest.disconnect());
    unmount();
    const { unmount: unmountAgain } = render(<App />);
    expect(latest.status).toBe("disconnected");
    unmountAgain();

    config = { ...config, storage: null };
    await connectAndLeave();
    render(<App />);
    expect(latest.status).toBe("disconnected");
  });

  it("ignores a stored value that makes no sense", () => {
    for (const value of ["nonsense", "{}", JSON.stringify({ kind: "relay", session: "{}" })]) {
      localStorage.setItem("jabat.connection", value);
      const { unmount } = render(<App />);
      expect(latest.status).toBe("disconnected");
      unmount();
    }
    expect(localStorage.getItem("jabat.connection")).toBeNull();
  });

  it("does what another tab does", async () => {
    await connectAndLeave();
    const stored = localStorage.getItem("jabat.connection") ?? "";
    render(<App />);
    /** Changes the storage like another tab would, which is the only case that causes an event. */
    const changeElsewhere = (value: string | null) =>
      act(() => {
        if (value === null) localStorage.removeItem("jabat.connection");
        else localStorage.setItem("jabat.connection", value);
        const init = { key: "jabat.connection", storageArea: localStorage };
        window.dispatchEvent(new StorageEvent("storage", init));
      });
    changeElsewhere(null);
    expect(latest.status).toBe("disconnected");
    changeElsewhere(stored);
    expect(latest.status).toBe("connected");
  });
});

describe("extension wallets", () => {
  function install(request: (args: { method: string }) => Promise<unknown>): () => void {
    const detail = {
      info: { uuid: "x", name: "Fake", rdns: "example.fake" },
      provider: { request },
    };
    const announce = () =>
      window.dispatchEvent(new CustomEvent("eip6963:announceProvider", { detail }));
    window.addEventListener("eip6963:requestProvider", announce);
    return () => window.removeEventListener("eip6963:requestProvider", announce);
  }

  it("connects and drops the QR pairing", async () => {
    const uninstall = install(async () => [address]);
    render(<App />);
    await openModal();
    fireEvent.click(screen.getByRole("button", { name: /Fake/ }));
    await screen.findByRole("button", { name: `Connected account ${address}` });
    expect(latest.wallet?.name).toBe("Fake");
    await waitFor(() => expect(relay.connections).toBe(0));
    uninstall();
  });

  it("comes back after a reload without asking, unless the user withdrew it", async () => {
    const methods: string[] = [];
    let isAllowed = true;
    const uninstall = install(async ({ method }) => {
      methods.push(method);
      return isAllowed ? [address] : [];
    });
    const first = render(<App />);
    await openModal();
    fireEvent.click(screen.getByRole("button", { name: /Fake/ }));
    await screen.findByRole("button", { name: `Connected account ${address}` });
    first.unmount();

    const second = render(<App />);
    await screen.findByRole("button", { name: `Connected account ${address}` });
    expect(latest.wallet?.name).toBe("Fake");
    expect(methods.filter((method) => method === "eth_requestAccounts")).toHaveLength(1);
    second.unmount();

    isAllowed = false;
    render(<App />);
    await waitFor(() => expect(localStorage.getItem("jabat.connection")).toBeNull());
    expect(latest.status).toBe("disconnected");
    uninstall();
  });

  it("ignores an approval that arrives after the user gave up", async () => {
    let approve: (accounts: string[]) => void = () => {};
    const uninstall = install(
      () =>
        new Promise((resolve) => {
          approve = resolve;
        }),
    );
    render(<App />);
    await openModal();
    fireEvent.click(screen.getByRole("button", { name: /Fake/ }));
    await screen.findByText("Approve in Fake");
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    await act(async () => approve([address]));
    expect(latest.status).toBe("disconnected");
    uninstall();
  });
});

describe("the passkey wallet", () => {
  const url = "https://wallet.example/open";
  const popup = { focus: vi.fn(), location: { href: "about:blank" } };
  const open = vi.fn((_url: string, _name: string, _features: string): object | null => popup);
  /** What the wallet found after the # when its window opened last. */
  const opened = () => popup.location.href.split("#")[1] ?? "";

  beforeEach(() => {
    open.mockClear();
    open.mockImplementation(() => popup);
    popup.location.href = "about:blank";
    vi.stubGlobal("open", open);
    config = { ...config, passkeyWallet: { name: "Finger", url } };
  });
  afterEach(() => vi.unstubAllGlobals());

  async function choose(): Promise<void> {
    await openModal();
    fireEvent.click(screen.getByRole("button", { name: /Fingerprint or face/ }));
  }

  async function connect(onRequest: () => unknown = () => "signed"): Promise<void> {
    await choose();
    await waitFor(() => expect(open).toHaveBeenCalled());
    const proposal = await scan(opened());
    await act(() => proposal.approve({ accounts: [account], onRequest }));
    await waitFor(() => expect(latest.status).toBe("connected"));
  }

  it("is offered only if the app has one", async () => {
    config = { ...config, passkeyWallet: undefined as never };
    render(<App />);
    await openModal();
    expect(screen.queryByRole("button", { name: /Fingerprint or face/ })).toBeNull();
  });

  it("opens with a link that the QR code did not show", async () => {
    render(<App />);
    const scannable = await openModal();
    fireEvent.click(screen.getByRole("button", { name: /Fingerprint or face/ }));
    await screen.findByText("Continue in the other window");
    expect(popup.location.href.startsWith(`${url}#jabat:`)).toBe(true);
    expect(opened()).toBe(latest.uri);
    expect(opened()).not.toBe(scannable);
    fireEvent.click(screen.getByRole("button", { name: "Open it again" }));
    expect(open).toHaveBeenCalledTimes(2);
    // Going back to the QR code must not show the link of the other wallet.
    fireEvent.click(screen.getByRole("button", { name: /Phone wallet/ }));
    await screen.findByRole("img", { name: /QR code/ });
    expect(latest.uri).not.toBe(opened());
    expect(latest.passkeyWallet).toBeNull();
  });

  it("asks for a click when the browser blocks the window", async () => {
    open.mockReturnValue(null);
    render(<App />);
    await choose();
    await waitFor(() => expect(latest.walletWindow).toBe("blocked"));
    open.mockReturnValue(popup);
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    expect(latest.walletWindow).toBe("opened");
  });

  it("opens for every request, and only while one is open", async () => {
    let answer = (_: string) => {};
    render(<App />);
    await connect(
      () =>
        new Promise((resolve) => {
          answer = resolve;
        }),
    );
    expect(latest.walletWindow).toBe("closed");
    // The wallet closed its window, so the browser opens an empty one.
    popup.location.href = "about:blank";
    const signature = latest.session?.request({ chainId: "eip155:1", method: "personal_sign" });
    await waitFor(() => expect(latest.walletWindow).toBe("opened"));
    expect(opened()).toBe("request");
    await new Promise((resolve) => setTimeout(resolve, 20));
    answer("signed");
    await expect(signature).resolves.toBe("signed");
    await waitFor(() => expect(latest.walletWindow).toBe("closed"));
  });

  it("never loads a wallet again that is open, because that could lose the request", async () => {
    render(<App />);
    await connect();
    const sign = () => latest.session?.request({ chainId: "eip155:1", method: "personal_sign" });
    popup.location.href = `${url}/after-a-redirect`;
    popup.focus.mockClear();
    await expect(sign()).resolves.toBe("signed");
    expect(popup.location.href).toBe(`${url}/after-a-redirect`);
    expect(popup.focus).toHaveBeenCalled();

    // Browsers hide the address of another website.
    const navigate = vi.fn();
    const foreign = {
      focus: vi.fn(),
      location: {
        get href(): string {
          throw new DOMException("Blocked", "SecurityError");
        },
        set href(value: string) {
          navigate(value);
        },
      },
    };
    open.mockReturnValue(foreign);
    await expect(sign()).resolves.toBe("signed");
    expect(navigate).not.toHaveBeenCalled();
    expect(foreign.focus).toHaveBeenCalled();
  });

  it("explains a request whose window was blocked", async () => {
    render(<App />);
    await connect(() => new Promise(() => {}));
    open.mockReturnValue(null);
    void latest.session?.request({ chainId: "eip155:1", method: "personal_sign" }).catch(() => {});
    const button = await screen.findByRole("button", { name: "Open wallet" });
    open.mockReturnValue(popup);
    popup.location.href = "about:blank";
    fireEvent.click(button);
    expect(opened()).toBe("request");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("can be managed from the account, also after a reload", async () => {
    const first = render(<App />);
    await connect();
    first.unmount();
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: `Connected account ${address}` }));
    for (const [name, page] of [
      [/^Backup/, "backup"],
      [/^Recovery phrase/, "phrase"],
      [/^Passkeys/, "passkeys"],
    ] as const) {
      fireEvent.click(screen.getByRole("button", { name }));
      expect(opened()).toBe(page);
    }
    // Looking after the wallet is not a request.
    expect(latest.walletWindow).toBe("closed");
    await expect(
      latest.session?.request({ chainId: "eip155:1", method: "personal_sign" }),
    ).resolves.toBe("signed");
  });
});

describe("Solana extensions", () => {
  const solana = "solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp";
  const solanaAddress = "4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU";

  function installSolana(): () => void {
    const connect = vi.fn(async () => ({
      accounts: [{ address: solanaAddress, chains: ["solana:mainnet"] }],
    }));
    const wallet = {
      name: "Both",
      icon: "",
      chains: ["solana:mainnet"],
      accounts: [],
      features: { "standard:connect": { connect } },
    };
    const onReady = (event: Event) => (event as CustomEvent).detail.register(wallet);
    window.addEventListener("wallet-standard:app-ready", onReady);
    return () => window.removeEventListener("wallet-standard:app-ready", onReady);
  }

  it("connect, and come back after a reload", async () => {
    const uninstall = installSolana();
    config = { ...config, chains: [solana] };
    const first = render(<App />);
    await openModal();
    // There is only one kind of chain, so there is nothing to tell apart.
    fireEvent.click(screen.getByRole("button", { name: "Both" }));
    await waitFor(() => expect(latest.accounts).toEqual([`${solana}:${solanaAddress}`]));
    first.unmount();
    render(<App />);
    await waitFor(() => expect(latest.status).toBe("connected"));
    expect(latest.wallet?.name).toBe("Both");
    uninstall();
  });

  it("say so when the app uses Ethereum too", async () => {
    const uninstall = installSolana();
    config = { ...config, chains: ["eip155:1", solana] };
    render(<App />);
    await openModal();
    expect(screen.getByRole("button", { name: /Both\s*Solana/ })).toBeDefined();
    uninstall();
  });
});

describe("wallet suggestions", () => {
  const announce = (rdns: string) => {
    const detail = { info: { uuid: "x", name: "Mine", rdns }, provider: { request: vi.fn() } };
    act(() => {
      window.dispatchEvent(new CustomEvent("eip6963:announceProvider", { detail }));
    });
  };

  it("lists wallets to install, without the ones that are there already", async () => {
    render(<App />);
    await openModal();
    expect(await screen.findByRole("button", { name: /MetaMask/ })).toBeDefined();
    announce("io.metamask");
    expect(screen.queryByRole("button", { name: /MetaMask/ })).toBeNull();
    expect(screen.getByRole("button", { name: "Mine" })).toBeDefined();
    expect(screen.getByRole("button", { name: /Rabby/ })).toBeDefined();
  });

  it("explains how to get a wallet and keeps the QR code ready", async () => {
    render(<App />);
    const uri = await openModal();
    fireEvent.click(await screen.findByRole("button", { name: /Rabby/ }));
    expect(screen.getByRole("link", { name: "Open website" }).getAttribute("href")).toBe(
      "https://rabby.io/",
    );
    fireEvent.click(screen.getByRole("button", { name: /Phone wallet/ }));
    await screen.findByRole("img", { name: /QR code/ });
    expect(latest.uri).toBe(uri);
  });

  it("filters by name", async () => {
    render(<App />);
    await openModal();
    const search = await screen.findByRole("searchbox", { name: "Search wallets" });
    fireEvent.change(search, { target: { value: "  rabb" } });
    expect(screen.getByRole("button", { name: /Rabby/ })).toBeDefined();
    expect(screen.queryByRole("button", { name: /MetaMask/ })).toBeNull();
    fireEvent.change(search, { target: { value: "nonsense" } });
    expect(screen.getByRole("status").textContent).toContain("nonsense");
  });

  describe("on a phone", () => {
    beforeEach(() => {
      vi.stubGlobal("navigator", { userAgent: "Mozilla/5.0 (iPhone) Mobile/15E148 Safari" });
      vi.stubGlobal("location", new URL("https://app.example/swap?token=private#secret"));
    });
    afterEach(() => vi.unstubAllGlobals());

    it("opens the page inside the wallet's app, and still offers to get it", async () => {
      render(<App />);
      await openModal();
      fireEvent.click(await screen.findByRole("button", { name: /MetaMask\s*Open/ }));
      expect(screen.getByRole("link", { name: "Open MetaMask" }).getAttribute("href")).toBe(
        "https://link.metamask.io/dapp/app.example/swap",
      );
      expect(screen.getByRole("link", { name: "Get the app" }).getAttribute("href")).toBe(
        "https://metamask.io/",
      );
    });

    it("does not promise that for wallets without such a link", async () => {
      render(<App />);
      await openModal();
      fireEvent.click(await screen.findByRole("button", { name: /Rabby Wallet\s*Get/ }));
      expect(screen.queryByRole("link", { name: /^Open/ })).toBeNull();
      expect(screen.getByRole("link", { name: "Get the app" })).toBeDefined();
    });

    it("does not promise that for a page without TLS, which the apps refuse", async () => {
      vi.stubGlobal("location", new URL("http://192.168.0.2:5173/"));
      render(<App />);
      await openModal();
      expect(await screen.findByRole("button", { name: /MetaMask\s*Get/ })).toBeDefined();
    });
  });

  it("suggests nothing when the app uses no eip155 chain", async () => {
    config = { ...config, chains: ["solana:mainnet"] };
    render(<App />);
    await openModal();
    await import("../src/wallets/catalog.ts");
    expect(screen.queryByRole("searchbox")).toBeNull();
  });
});

describe("wallet catalog", () => {
  it("has no duplicates and links only to secure pages", () => {
    const unique = (values: readonly string[]) => expect(new Set(values).size).toBe(values.length);
    unique(catalog.map(({ name }) => name));
    unique(catalog.map(({ chromeId }) => chromeId));
    unique(catalog.flatMap(({ rdns }) => rdns));
    for (const { rdns, icon, website, chromeId, hasApp, appLink } of catalog) {
      if (appLink) expect(hasApp).toBe(true);
      expect(rdns.length).toBeGreaterThan(0);
      expect(icon).toMatch(/\.webp$/);
      expect(new URL(website).protocol).toBe("https:");
      expect(chromeId).toMatch(/^[a-p]{32}$/);
    }
  });
});

describe("links into the wallets' apps", () => {
  // As in the documentation of each wallet. CONTRIBUTING.md says where that is.
  it.each([
    ["MetaMask", "https://link.metamask.io/dapp/app.example/a%20b"],
    [
      "Phantom",
      "https://phantom.com/ul/browse/https%3A%2F%2Fapp.example%2Fa%2520b?ref=https%3A%2F%2Fapp.example%2Fa%2520b",
    ],
    ["Coinbase Wallet", "https://go.cb-w.com/dapp?cb_url=https%3A%2F%2Fapp.example%2Fa%2520b"],
    [
      "OKX Wallet",
      "https://web3.okx.com/download?deeplink=okx%3A%2F%2Fwallet%2Fdapp%2Furl%3FdappUrl%3Dhttps%253A%252F%252Fapp.example%252Fa%252520b",
    ],
    [
      "Ronin Wallet",
      "https://wallet.roninchain.com/in_app_browser?url=https%3A%2F%2Fapp.example%2Fa%2520b",
    ],
    [
      "Backpack",
      "https://backpack.app/ul/v1/browse/https%3A%2F%2Fapp.example%2Fa%2520b?ref=https%3A%2F%2Fapp.example%2Fa%2520b",
    ],
    ["Bitget Wallet", "https://bkcode.vip?action=dapp&url=https%3A%2F%2Fapp.example%2Fa%2520b"],
  ])("%s", (name, expected) => {
    const wallet = catalog.find((candidate) => candidate.name === name);
    expect(wallet?.appLink?.("https://app.example/a%20b")).toBe(expected);
  });

  it("are all covered above", () => {
    expect(catalog.filter(({ appLink }) => appLink)).toHaveLength(7);
  });
});

it("renders on a server", () => {
  expect(renderToString(<App />)).toContain("Connect wallet");
});
