// @vitest-environment jsdom
import { openPairing, RpcError } from "@jabat/core";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { type ReactElement, StrictMode } from "react";
import { toHex } from "viem";
import { packetToBytes } from "viem/ens";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRelay } from "../../core/test/memory-relay.ts";
import {
  ConnectButton,
  type JabatConfig,
  JabatProvider,
  useJabat,
  useTokens,
} from "../src/index.ts";
import { encodeTransfer } from "../src/transfer.ts";
import { FakeChain } from "./fake-chain.ts";

const [me, second] = [`0x${"1".repeat(40)}`, `0x${"2".repeat(40)}`];
const friend = "0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045";
const usdc = "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48";
const usdt = "0xdAC17F958D2ee523a2206206994597C13D831ec7";
const [ethereum, optimism] = ["eip155:1", "eip155:10"];
const hash = `0x${"ab".repeat(32)}`;
const ETHER = 10n ** 18n;

let chain: FakeChain;
let config: JabatConfig;
let relay: MemoryRelay;
let latest: ReturnType<typeof useJabat>;
let balances: ReturnType<typeof useTokens>;
let onRequest: ReturnType<typeof vi.fn<(request: unknown) => unknown>>;

function Probe(): null {
  latest = useJabat();
  balances = useTokens();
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
  chain = new FakeChain();
  chain.balances[me] = 2n * ETHER;
  chain.tokens[usdt.toLowerCase()] = { decimals: 6, balances: { [me]: 3_000_000n } };
  chain.tokens[usdc.toLowerCase()] = { decimals: 6, balances: { [me]: 1_500_000_000n } };
  chain.prices["0x8fffffd4afb6115b954bd326cbe7b4ba576818f6"] = 99_990_000n;
  chain.prices["0x5f4ec3df9cbd43714fe2740f5e3616155c5b8419"] = 200_000_000_000n;
  chain.names[toHex(packetToBytes("alice.eth"))] = friend;
  vi.stubGlobal("fetch", chain.fetch);
  relay = new MemoryRelay();
  onRequest = vi.fn(() => hash);
  config = {
    relayUrl: "wss://relay.example",
    metadata: { name: "Example", url: "https://app.example" },
    chains: [ethereum, optimism],
    networks: { [ethereum]: { rpcUrl: "https://ethereum.example" } },
    connectTransport: relay.connect,
  };
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const button = (name: string | RegExp) => screen.getByRole("button", { name });
const press = (name: string | RegExp) => fireEvent.click(button(name));
const type = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
const problem = async () =>
  (await screen.findByText(/./, { selector: ".jabat-problem" })).textContent;

async function open(): Promise<void> {
  render(<App />);
  press("Connect wallet");
  await waitFor(() => expect(latest.uri).not.toBeNull());
  const proposal = await openPairing(latest.uri ?? "", { connectTransport: relay.connect });
  const accounts = [me, second].map((address) => `${ethereum}:${address}`);
  await act(async () => {
    await proposal.approve({ accounts: [...accounts, `${optimism}:${me}`], onRequest });
  });
  await waitFor(() => expect(latest.status).toBe("connected"));
  press(/^Connected account/);
  await screen.findByRole("button", { name: /^Tokens/ });
}

describe("tokens", () => {
  it("are listed with the most valuable first", async () => {
    await open();
    // What has no price is not in the sum.
    await waitFor(() => expect(button(/^Tokens/).textContent).toBe("TokensUSDC, USDT$1,499.85"));
    press(/^Tokens/);
    const rows = within(screen.getByRole("dialog"))
      .getAllByRole("button")
      .map(({ textContent }) => textContent);
    expect(rows.slice(-2)).toEqual(["USDCUSDC1,500$1,499.85", "USDTTether3"]);
    expect(balances).toMatchObject({ status: "ready", usd: "$1,499.85" });
    expect(balances.tokens[0]).toMatchObject({ text: "1,500 USDC", usd: "$1,499.85" });
  });

  it("are looked for once, and then only those that are there are asked again", async () => {
    await open();
    const sizes = (): number[] =>
      chain.calls
        .filter(({ params }) => JSON.stringify(params).includes("82ad56cb"))
        .map(({ size }) => size);
    const search = Math.max(...sizes());
    expect(search).toBeGreaterThan(100_000);
    // The window looks for them as well when it opens.
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
    chain.calls.length = 0;
    await act(async () => void document.dispatchEvent(new Event("visibilitychange")));
    await waitFor(() => expect(sizes().length).toBeGreaterThan(0));
    expect(Math.max(...sizes())).toBeLessThan(5_000);
  });

  it("have a page of their own if there are many", async () => {
    const own = Array.from({ length: 5 }, (_, index) => {
      const address = `0x${String(index).padStart(40, "9")}`;
      chain.tokens[address] = { decimals: 0, balances: { [me]: BigInt(index + 1) } };
      return { address, symbol: `T${index}`, decimals: 0 };
    });
    config = {
      ...config,
      networks: { [ethereum]: { rpcUrl: "https://ethereum.example", tokens: own } },
    };
    await open();
    expect(button(/^Tokens/).textContent).toContain("and 5 more");
    press(/^Tokens/);
    expect(button(/^T4/).textContent).toBe("TT4T45");
  });

  it("belong to one account, on one network", async () => {
    await open();
    act(() => latest.selectAccount(second));
    await waitFor(() => expect(balances).toMatchObject({ status: "ready", tokens: [] }));
    expect(screen.queryByRole("button", { name: /^Tokens/ })).toBeNull();
    await act(() => latest.switchChain(optimism));
    expect(balances.status).toBe("unavailable");
  });
});

describe("sending", () => {
  it("shows the transfer, and then asks the wallet for exactly that", async () => {
    await open();
    press(/^Tokens/);
    press(/^USDC/);
    expect(screen.getByRole("dialog", { name: "Send" })).toBeDefined();
    type("To", "alice.eth");
    type("Amount", "12,5");
    expect(screen.getByLabelText<HTMLInputElement>("Amount").value).toBe("12.5");
    press("Continue");
    await screen.findByText("You send");
    await waitFor(() => {
      const text = screen.getByRole("dialog").textContent;
      const parts = [
        "12.5 USDC",
        "$12.49",
        "alice.eth",
        friend,
        "Ethereum",
        "0.000021 ETH",
        "$0.04",
      ];
      expect(parts.filter((part) => !text?.includes(part))).toEqual([]);
    });
    expect(onRequest).not.toHaveBeenCalled();
    press("Send");
    await screen.findByText("On its way");
    expect(onRequest).toHaveBeenCalledOnce();
    expect(onRequest.mock.lastCall?.[0]).toEqual({
      chainId: ethereum,
      method: "eth_sendTransaction",
      params: [{ from: me, to: usdc, value: "0x0", data: encodeTransfer(friend, 12_500_000n) }],
    });
    expect(screen.getByRole("link", { name: "Explorer" }).getAttribute("href")).toContain(hash);
    press("Done");
    expect(await screen.findByText("Sent 12.5 USDC")).toBeDefined();
  });

  it("sends the currency of the network, and everything of it", async () => {
    await open();
    press("Send");
    type("To", friend);
    press("Max");
    expect(screen.getByLabelText<HTMLInputElement>("Amount").value).toBe("2");
    press("Continue");
    await screen.findByText("You send");
    const amount = 2n * ETHER - 3n * 21_000n * 10n ** 9n;
    expect(screen.getByText("1.999937 ETH")).toBeDefined();
    press("Send");
    await screen.findByText("On its way");
    expect(onRequest.mock.lastCall?.[0]).toMatchObject({
      params: [{ from: me, to: friend, value: `0x${amount.toString(16)}` }],
    });
  });

  it("takes the typed amount after all, if the user changes their mind about everything", async () => {
    await open();
    press("Send");
    type("To", friend);
    press("Max");
    type("Amount", "0.1");
    press("Continue");
    expect(await screen.findByText("0.1 ETH")).toBeDefined();
  });

  it("explains a mistake next to the field, and keeps what was typed", async () => {
    await open();
    press("Send");
    type("To", friend.replace("6045", "6046"));
    type("Amount", "1");
    press("Continue");
    expect(await problem()).toContain("There is a mistake in this address");
    expect(screen.getByLabelText("To").getAttribute("aria-invalid")).toBe("true");
    await waitFor(() => expect(document.activeElement).toBe(screen.getByLabelText("To")));
    type("To", friend);
    type("Amount", "5");
    press("Continue");
    expect(await problem()).toBe("You have only 2 ETH.");
    await waitFor(() => expect(document.activeElement).toBe(screen.getByLabelText("Amount")));
    type("Amount", "1.5");
    press("Continue");
    await screen.findByText("You send");
    press("Back");
    expect(screen.getByLabelText<HTMLInputElement>("Amount").value).toBe("1.5");
    expect(screen.getByLabelText<HTMLInputElement>("To").value).toBe(friend);
    press("Back");
    expect(screen.getByRole("dialog", { name: "Account" })).toBeDefined();
  });

  it("can pick another asset, which starts with an empty amount", async () => {
    await open();
    press("Send");
    type("Amount", "1");
    press(/^ETH/);
    press(/^USDT/);
    expect(button(/^USDT/).textContent).toContain("You have 3");
    expect(screen.getByLabelText<HTMLInputElement>("Amount").value).toBe("");
  });

  it("goes back to the review when the wallet declines", async () => {
    onRequest.mockImplementationOnce(() => {
      throw new RpcError(4001, "No");
    });
    await open();
    press("Send");
    type("To", friend);
    type("Amount", "1");
    press("Continue");
    await screen.findByText("You send");
    press("Send");
    expect(await problem()).toContain("Nothing was sent");
    press("Try again");
    await screen.findByText("On its way");
    expect(onRequest).toHaveBeenCalledTimes(2);
  });

  it("works everything out anew when the wallet finds that too little is left for the fee", async () => {
    onRequest.mockImplementationOnce(() => {
      throw new RpcError(-32603, "The total cost exceeds the balance");
    });
    await open();
    press("Send");
    type("To", friend);
    press("Max");
    press("Continue");
    await screen.findByText("You send");
    press("Send");
    expect(await problem()).toContain("exceeds the balance");
    // The fee has risen in the meantime.
    chain.gasPrice = 2_000_000_000n;
    press("Check again");
    expect(await screen.findByText("1.999874 ETH")).toBeDefined();
    expect(onRequest).toHaveBeenCalledOnce();
    press("Send");
    await screen.findByText("On its way");
    const amount = 2n * ETHER - 3n * 21_000n * 2n * 10n ** 9n;
    expect(onRequest.mock.lastCall?.[0]).toMatchObject({
      params: [{ value: `0x${amount.toString(16)}` }],
    });
  });

  it("starts over when the account changes, so that nothing is sent from another one", async () => {
    await open();
    press("Send");
    type("To", friend);
    type("Amount", "1");
    press("Continue");
    await screen.findByText("You send");
    act(() => latest.selectAccount(second));
    expect(screen.queryByText("You send")).toBeNull();
    expect(screen.getByLabelText<HTMLInputElement>("Amount").value).toBe("");
  });

  it("is only offered where it works, and if the app wants it", async () => {
    await open();
    await act(() => latest.switchChain(optimism));
    expect(screen.queryByRole("button", { name: "Send" })).toBeNull();
    cleanup();
    localStorage.clear();
    config = { ...config, features: { send: false } };
    render(<App />);
    press("Connect wallet");
    await waitFor(() => expect(latest.uri).not.toBeNull());
    const proposal = await openPairing(latest.uri ?? "", { connectTransport: relay.connect });
    await act(async () => {
      await proposal.approve({ accounts: [`${ethereum}:${me}`], onRequest });
    });
    fireEvent.click(await screen.findByRole("button", { name: /^Connected account/ }));
    fireEvent.click(await screen.findByRole("button", { name: /^Tokens/ }));
    expect(screen.getByText("1,500")).toBeDefined();
    expect(screen.queryByRole("button", { name: /^USDC/ })).toBeNull();
    press("Back");
    expect(screen.queryByRole("button", { name: "Send" })).toBeNull();
  });
});
