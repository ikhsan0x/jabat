// @vitest-environment jsdom
import { openPairing } from "@jabat/core";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { type ReactElement, StrictMode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRelay } from "../../core/test/memory-relay.ts";
import { ConnectButton, type JabatConfig, JabatProvider, useJabat } from "../src/index.ts";

const [first, second] = [`0x${"1".repeat(40)}`, `0x${"2".repeat(40)}`];
const [ethereum, optimism, sepolia] = ["eip155:1", "eip155:10", "eip155:11155111"];
const hash = `0x${"ab".repeat(32)}`;
const ETHER = 10n ** 18n;

let config: JabatConfig;
let relay: MemoryRelay;
let latest: ReturnType<typeof useJabat>;
/** What the networks answer, by method. */
let answers: Record<string, unknown>;
const rpc = vi.fn(async (url: string, init: RequestInit) => {
  const { method, params } = JSON.parse(String(init.body));
  const answer = answers[method];
  if (answer instanceof Error) throw answer;
  const result = typeof answer === "function" ? await answer(url, params) : answer;
  return Response.json({ result });
});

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
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function () {
    this.open = false;
  };
  localStorage.clear();
  rpc.mockClear();
  answers = { eth_getBalance: `0x${(ETHER * 2n).toString(16)}` };
  vi.stubGlobal("fetch", rpc);
  relay = new MemoryRelay();
  config = {
    relayUrl: "wss://relay.example",
    metadata: { name: "Example", url: "https://app.example" },
    chains: [ethereum, optimism, sepolia],
    networks: {
      [ethereum]: { rpcUrl: "https://ethereum.example" },
      [optimism]: { rpcUrl: "https://optimism.example" },
    },
    connectTransport: relay.connect,
  };
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

/** Connects a phone wallet that shares the accounts. */
async function connect(
  accounts: readonly string[],
  onRequest: () => unknown = () => "signed",
): Promise<void> {
  fireEvent.click(screen.getByRole("button", { name: "Connect wallet" }));
  await waitFor(() => expect(latest.uri).not.toBeNull());
  const proposal = await openPairing(latest.uri ?? "", { connectTransport: relay.connect });
  await act(() => proposal.approve({ accounts, onRequest }));
  await waitFor(() => expect(latest.status).toBe("connected"));
}

const button = (name: string | RegExp) => screen.getByRole("button", { name });
const openAccount = () => fireEvent.click(button(/^Connected account/));

/** An Ethereum extension that has a network of its own, like a real one. */
class FakeExtension {
  chainId = 1;
  accounts = [first, second];
  readonly known = new Set([1, 10]);
  readonly handlers = new Map<string, (value: unknown) => void>();
  readonly calls: { method: string; params?: unknown }[] = [];
  refuses = false;

  readonly provider = {
    on: (event: string, handler: (value: unknown) => void) => this.handlers.set(event, handler),
    removeListener: (event: string) => this.handlers.delete(event),
    request: async (call: { method: string; params?: unknown }) => {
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
        case "wallet_switchEthereumChain":
          if (this.refuses) throw { code: 4001, message: "User rejected" };
          if (!this.known.has(Number(param?.chainId))) throw { code: 4902, message: "Unknown" };
          this.pick(Number(param?.chainId));
          return null;
        default:
          return "signed";
      }
    },
  };

  /** What happens when the user picks a network in the extension. */
  pick(chainId: number): void {
    this.chainId = chainId;
    this.handlers.get("chainChanged")?.(`0x${chainId.toString(16)}`);
  }

  install(): () => void {
    const detail = { info: { uuid: "x", name: "Fox", rdns: "fox" }, provider: this.provider };
    const announce = () =>
      window.dispatchEvent(new CustomEvent("eip6963:announceProvider", { detail }));
    window.addEventListener("eip6963:requestProvider", announce);
    return () => window.removeEventListener("eip6963:requestProvider", announce);
  }
}

describe("the account window", () => {
  it("shows the balance, and links to the explorer", async () => {
    render(<App />);
    await connect([`${ethereum}:${first}`]);
    openAccount();
    const dialog = within(screen.getByRole("dialog", { name: "Your account" }));
    expect(await dialog.findByText("2 ETH")).toBeDefined();
    expect(dialog.getByRole("link", { name: "Explorer" }).getAttribute("href")).toBe(
      `https://etherscan.io/address/${first}`,
    );
    expect(dialog.getByText("Phone wallet")).toBeDefined();
    expect(rpc).toHaveBeenCalledWith("https://ethereum.example", expect.anything());
  });

  it("never shows the balance of another account or network", async () => {
    let answer = (_: string) => {};
    answers.eth_getBalance = (url: string) =>
      url.includes("ethereum")
        ? "0x1bc16d674ec80000"
        : new Promise((resolve) => (answer = resolve));
    render(<App />);
    await connect([`${ethereum}:${first}`, `${optimism}:${first}`]);
    openAccount();
    const dialog = within(screen.getByRole("dialog"));
    await dialog.findByText("2 ETH");
    await act(() => latest.switchChain(optimism));
    expect(screen.queryByText("2 ETH")).toBeNull();
    expect(dialog.getByText("Loading the balance")).toBeDefined();
    await act(async () => answer("0x0"));
    expect(await dialog.findByText("0 ETH")).toBeDefined();
  });

  it("shows the name and the value in dollars", async () => {
    const word = (value: bigint | number) => value.toString(16).padStart(64, "0");
    const name = `0x${[96, 0, 0, 9].map(word).join("")}${"616c6963652e657468".padEnd(64, "0")}`;
    const price = `0x${[1, 155_491_000_000, 0, Math.floor(Date.now() / 1000), 1].map(word).join("")}`;
    answers.eth_call = (_: string, [{ to, data }]: [{ to: string; data: string }]) =>
      to.startsWith("0xeeee") ? (data.includes("1".repeat(40)) ? name : `0x${word(96)}`) : price;
    render(<App />);
    await connect([first, second].flatMap((a) => [`${ethereum}:${a}`, `${sepolia}:${a}`]));
    const account = await screen.findByRole("button", {
      name: `Connected account alice.eth, ${first}`,
    });
    expect(account.textContent).toContain("alice.eth");
    fireEvent.click(account);
    const dialog = within(screen.getByRole("dialog"));
    expect(await dialog.findByText("$3,109.82")).toBeDefined();
    expect(dialog.getByText("alice.eth")).toBeDefined();
    expect(dialog.getByText("0x1111…1111")).toBeDefined();
    fireEvent.click(button(/^Account\s*1 of 2/));
    expect(await screen.findByRole("button", { name: /^alice.eth/ })).toBeDefined();
    expect(button(/^Account 2/)).toBeDefined();

    // What is on a test network is worth nothing.
    await act(() => latest.switchChain(sepolia));
    fireEvent.click(button("Back"));
    expect(dialog.queryByText(/\$/)).toBeNull();
  });

  it("never shows the name of another account", async () => {
    const name = `0x${[96, 0, 0, 9].map((n) => n.toString(16).padStart(64, "0")).join("")}${"616c6963652e657468".padEnd(64, "0")}`;
    answers.eth_call = (_: string, [{ data }]: [{ data: string }]) =>
      data.includes("1".repeat(40)) ? name : new Promise(() => {});
    render(<App />);
    await connect([`${ethereum}:${first}`, `${ethereum}:${second}`]);
    await screen.findByText("alice.eth");
    act(() => latest.selectAccount(second));
    expect(screen.queryByText("alice.eth")).toBeNull();
    expect(screen.getByText("0x2222…2222")).toBeDefined();
  });

  it("asks no network for anything if the app names no RPC URL", async () => {
    config = { ...config, networks: {} };
    render(<App />);
    await connect([`${sepolia}:${first}`]);
    openAccount();
    expect(screen.queryByText(/balance/i)).toBeNull();
    expect(rpc).not.toHaveBeenCalled();
  });

  it("offers to try again when the balance does not load", async () => {
    answers = { eth_getBalance: new Error("offline") };
    render(<App />);
    await connect([`${ethereum}:${first}`]);
    openAccount();
    const retry = await screen.findByRole("button", { name: "Try again" });
    answers = { eth_getBalance: "0x0" };
    fireEvent.click(retry);
    expect((await screen.findAllByText("0 ETH")).length).toBeGreaterThan(0);
  });

  it("shows the whole address to receive something", async () => {
    render(<App />);
    await connect([`${ethereum}:${first}`]);
    openAccount();
    fireEvent.click(button("Receive"));
    expect(screen.getByRole("img", { name: "QR code of your address" })).toBeDefined();
    expect(screen.getByText(first)).toBeDefined();
    expect(screen.getByText(/Send only what is on Ethereum/)).toBeDefined();
    fireEvent.click(button("Back"));
    expect(screen.getByRole("dialog", { name: "Your account" })).toBeDefined();
  });

  it("switches between accounts, and remembers the choice", async () => {
    const accounts = [`${ethereum}:${first}`, `${ethereum}:${second}`];
    const { unmount } = render(<App />);
    await connect(accounts);
    openAccount();
    fireEvent.click(button(/^Account\s*1 of 2/));
    fireEvent.click(button(/^Account 2/));
    expect(latest.address).toBe(second);
    expect(button(/^Account\s*2 of 2/)).toBeDefined();
    unmount();
    render(<App />);
    await waitFor(() => expect(latest.address).toBe(second));
  });
});

describe("networks", () => {
  it("switch without asking a phone wallet, which approved them all", async () => {
    render(<App />);
    await connect([`${ethereum}:${first}`, `${optimism}:${first}`]);
    fireEvent.click(button("Network: Ethereum"));
    // The wallet did not share the third one.
    expect(button(/^Sepolia/)).toHaveProperty("disabled", true);
    fireEvent.click(button(/^OP Mainnet/));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(latest.chainId).toBe(optimism);
    expect(button("Network: OP Mainnet")).toBeDefined();
    await waitFor(() =>
      expect(rpc).toHaveBeenLastCalledWith("https://optimism.example", expect.anything()),
    );
    await expect(latest.switchChain(sepolia)).rejects.toMatchObject({ code: "invalid_argument" });
  });

  it("are not offered if the app uses only one", async () => {
    config = { ...config, chains: [ethereum] };
    render(<App />);
    await connect([`${ethereum}:${first}`]);
    expect(screen.queryByRole("button", { name: /^Network/ })).toBeNull();
    openAccount();
    expect(screen.queryByRole("button", { name: /^Network/ })).toBeNull();
  });

  describe("with an extension", () => {
    let extension: FakeExtension;
    let uninstall: () => void;

    beforeEach(() => {
      extension = new FakeExtension();
      uninstall = extension.install();
    });
    afterEach(() => uninstall());

    async function connectExtension(): Promise<void> {
      fireEvent.click(screen.getByRole("button", { name: "Connect wallet" }));
      fireEvent.click(await screen.findByRole("button", { name: "Fox" }));
      await waitFor(() => expect(latest.status).toBe("connected"));
    }

    it("start with the one that the extension uses, and follow it", async () => {
      extension.chainId = 10;
      render(<App />);
      await connectExtension();
      expect(latest.chainId).toBe(optimism);
      act(() => extension.pick(1));
      expect(latest.chainId).toBe(ethereum);
      // The app does not use Polygon.
      act(() => extension.pick(137));
      expect(latest.chainId).toBe(ethereum);
    });

    it("are switched in the extension too", async () => {
      render(<App />);
      await connectExtension();
      fireEvent.click(button("Network: Ethereum"));
      fireEvent.click(button(/^OP Mainnet/));
      await waitFor(() => expect(latest.chainId).toBe(optimism));
      expect(extension.chainId).toBe(10);
    });

    it("stay as they are when the user declines, and say so", async () => {
      extension.refuses = true;
      render(<App />);
      await connectExtension();
      fireEvent.click(button("Network: Ethereum"));
      fireEvent.click(button(/^OP Mainnet/));
      expect((await screen.findByRole("alert")).textContent).toContain("still on Ethereum");
      expect(latest.chainId).toBe(ethereum);
      expect(button(/^OP Mainnet/)).toHaveProperty("disabled", false);
    });

    it("are added if the extension does not have them", async () => {
      extension.known.delete(10);
      render(<App />);
      await connectExtension();
      await act(() => latest.switchChain(optimism));
      expect(latest.chainId).toBe(optimism);
      const added = extension.calls.find(({ method }) => method === "wallet_addEthereumChain");
      expect(added?.params).toEqual([
        {
          chainId: "0xa",
          chainName: "OP Mainnet",
          nativeCurrency: { name: "ETH", symbol: "ETH", decimals: 18 },
          rpcUrls: ["https://optimism.example"],
          blockExplorerUrls: ["https://optimistic.etherscan.io"],
        },
      ]);
    });

    it("cannot be added without an RPC URL", async () => {
      render(<App />);
      await connectExtension();
      await expect(latest.switchChain(sepolia)).rejects.toMatchObject({ code: 4902 });
      expect(latest.chainId).toBe(ethereum);
    });

    it("use the account that the user picks in the extension", async () => {
      render(<App />);
      await connectExtension();
      act(() => latest.selectAccount(second));
      act(() => extension.handlers.get("accountsChanged")?.([first]));
      expect(latest.address).toBe(first);
    });
  });
});

describe("activity", () => {
  const send = (transaction: object = { value: "0x16345785d8a0000" }) =>
    latest.session?.request({
      chainId: ethereum,
      method: "eth_sendTransaction",
      params: [{ from: first, to: second, ...transaction }],
    });

  it("lists what the wallet sent, and how it ended", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"], shouldAdvanceTime: true });
    answers.eth_getTransactionReceipt = null;
    render(<App />);
    await connect([`${ethereum}:${first}`], () => hash);
    await act(async () => void (await send()));
    openAccount();
    const item = screen.getByRole("link", { name: /Sent 0.1 ETH/ });
    expect(item.getAttribute("href")).toBe(`https://etherscan.io/tx/${hash}`);
    expect(item.textContent).toContain("just now");
    await act(() => vi.advanceTimersByTimeAsync(4_100));
    expect(latest.activity[0]?.status).toBe("pending");

    const balances = rpc.mock.calls.filter(([, { body }]) => String(body).includes("getBalance"));
    answers.eth_getTransactionReceipt = { status: "0x1" };
    await act(() => vi.advanceTimersByTimeAsync(4_100));
    expect(item.textContent).toContain("Confirmed");
    // The balance is different now.
    const later = rpc.mock.calls.filter(([, { body }]) => String(body).includes("getBalance"));
    expect(later.length).toBeGreaterThan(balances.length);
  });

  it("tells a failure, and does not call everything a payment", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"], shouldAdvanceTime: true });
    answers.eth_getTransactionReceipt = { status: "0x0" };
    render(<App />);
    await connect([`${ethereum}:${first}`], () => hash);
    await act(async () => void (await send({ data: "0xa9059cbb", value: "0x0" })));
    await act(() => vi.advanceTimersByTimeAsync(4_100));
    openAccount();
    const item = screen.getByRole("link", { name: /Contract call/ });
    expect(item.textContent).toContain("Failed");
  });

  it("survives a reload, but not a disconnect", async () => {
    const { unmount } = render(<App />);
    await connect([`${ethereum}:${first}`], () => hash);
    await act(async () => void (await send()));
    unmount();
    render(<App />);
    await waitFor(() => expect(latest.activity).toHaveLength(1));
    act(() => latest.disconnect());
    expect(latest.activity).toEqual([]);
    expect(localStorage.length).toBe(0);
  });

  it("leaves out signatures and refusals", async () => {
    render(<App />);
    await connect([`${ethereum}:${first}`], () => "0xsignature");
    await latest.session?.request({ chainId: ethereum, method: "personal_sign", params: [] });
    await send();
    expect(latest.activity).toEqual([]);
  });

  it("ignores storage that someone else wrote to", async () => {
    localStorage.setItem("jabat.activity", JSON.stringify([{ id: 5 }, null]));
    render(<App />);
    expect(latest.activity).toEqual([]);
  });
});
