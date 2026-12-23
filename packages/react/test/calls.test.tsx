// @vitest-environment jsdom
import { createCallsId, openPairing, RpcError, type WalletRequest } from "@jabat/core";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { type ReactElement, StrictMode } from "react";
import { encodeFunctionData, erc20Abi } from "viem";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRelay } from "../../core/test/memory-relay.ts";
import { ConnectButton, type JabatConfig, JabatProvider, useJabat } from "../src/index.ts";
import { FakeChain } from "./fake-chain.ts";
import { FakeExtension } from "./fake-extension.ts";

const me = `0x${"1".repeat(40)}`;
const friend = `0x${"2".repeat(40)}`;
const usdc = "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48";
const [ethereum, optimism] = ["eip155:1", "eip155:10"];
const [first, second] = [`0x${"a".repeat(64)}`, `0x${"b".repeat(64)}`];
const calls = [{ to: friend, value: 10n ** 17n }, { to: friend }];

let chain: FakeChain;
let config: JabatConfig;
let relay: MemoryRelay;
let latest: ReturnType<typeof useJabat>;
let onRequest: ReturnType<typeof vi.fn<(request: WalletRequest) => unknown>>;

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
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"], shouldAdvanceTime: true });
  chain = new FakeChain();
  vi.stubGlobal("fetch", chain.fetch);
  relay = new MemoryRelay();
  const hashes = [first, second];
  onRequest = vi.fn(({ method }) => {
    if (method === "eth_sendTransaction") return hashes.shift();
    throw new RpcError(4200, "Unsupported");
  });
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
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const later = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
const methods = () => onRequest.mock.calls.map(([{ method }]) => method);

async function connect(target: string | RegExp = "Connect wallet", approval: object = {}) {
  render(<App />);
  fireEvent.click(screen.getByRole("button", { name: "Connect wallet" }));
  if (target !== "Connect wallet") fireEvent.click(screen.getByRole("button", { name: target }));
  await waitFor(() => expect(latest.uri).not.toBeNull());
  const proposal = await openPairing(latest.uri ?? "", { connectTransport: relay.connect });
  const accounts = [`${ethereum}:${me}`, `${optimism}:${me}`];
  await act(async () => void (await proposal.approve({ accounts, onRequest, ...approval })));
  await waitFor(() => expect(latest.status).toBe("connected"));
}

/** Starts the batch, and returns how it ends. */
function start(options?: { isAtomic?: boolean }) {
  let id: string | null = null;
  const sent = latest.sendCalls(calls, options).then((value) => {
    id = value;
    return value;
  });
  sent.catch(() => {});
  return { sent, getId: () => id };
}

describe("a wallet that knows no batches", () => {
  it("gets the next call when the last is confirmed, and it all becomes one activity", async () => {
    await connect();
    const { sent, getId } = start();
    await waitFor(() => expect(latest.activity).toHaveLength(1));
    await later(5_000);
    expect(methods()).toEqual(["eth_sendTransaction"]);
    expect(getId()).toBeNull();

    chain.receipts[first] = "0x1";
    await later(3_000);
    await waitFor(() => expect(getId()).not.toBeNull());
    expect(methods()).toEqual(["eth_sendTransaction", "eth_sendTransaction"]);
    const id = await sent;
    expect(id).toBe(createCallsId(ethereum, [first, second]));
    expect(latest.activity).toEqual([
      expect.objectContaining({
        id,
        transactions: [first, second],
        title: "Sent 0.1 ETH and 1 more",
        status: "pending",
      }),
    ]);
    chain.receipts[second] = "0x1";
    await later(4_100);
    expect(latest.activity[0]?.status).toBe("confirmed");
  });

  it("does not get the next call when the last failed", async () => {
    await connect();
    chain.receipts[first] = "0x0";
    const { sent } = start();
    await later(100);
    expect(await sent).toBe(createCallsId(ethereum, [first, null]));
    expect(methods()).toHaveLength(1);
    await later(4_100);
    expect(latest.activity).toEqual([expect.objectContaining({ status: "failed" })]);
  });

  it("leaves a part undone when the user stops", async () => {
    onRequest
      .mockImplementationOnce(() => first)
      .mockImplementationOnce(() => {
        throw new RpcError(4001, "No");
      });
    chain.receipts[first] = "0x1";
    await connect();
    const { sent } = start();
    await later(100);
    await sent;
    await later(4_100);
    expect(latest.activity).toEqual([
      expect.objectContaining({ status: "partial", transactions: [first] }),
    ]);
    fireEvent.click(screen.getByRole("button", { name: /^Connected account/ }));
    expect(screen.getByRole("button", { name: /^Activity/ }).textContent).toContain(
      "Partly failed",
    );
    fireEvent.click(screen.getByRole("button", { name: /^Activity/ }));
    expect(screen.getByRole("link").getAttribute("href")).toContain(first);
  });

  it("is not asked for anything if the app needs all or nothing", async () => {
    await connect();
    await expect(latest.sendCalls(calls, { isAtomic: true })).rejects.toMatchObject({ code: 5760 });
    onRequest.mockImplementation(() => {
      throw new RpcError(4001, "No");
    });
    await expect(latest.sendCalls(calls)).rejects.toMatchObject({ code: 4001 });
    expect(methods()).toEqual(["eth_sendTransaction"]);
    expect(latest.activity).toEqual([]);
  });

  it("gets them without a pause where nobody can tell whether one is confirmed", async () => {
    await connect();
    await act(() => latest.switchChain(optimism));
    expect(await latest.sendCalls(calls)).toBe(createCallsId(optimism, [first, second]));
    expect(latest.activity).toHaveLength(1);
  });
});

describe("the fingerprint wallet", () => {
  it("opens once for the whole batch, and is not needed to follow it", async () => {
    const popup = { closed: false, focus: () => {}, location: { href: "" } };
    const open = vi.fn((url: string) => {
      popup.location.href = url;
      return popup;
    });
    vi.stubGlobal("open", open);
    vi.stubGlobal("navigator", Object.assign(navigator, { userActivation: { isActive: true } }));
    config = { ...config, passkeyWallet: { name: "Finger", url: "https://wallet.example" } };
    const id = createCallsId(ethereum, [first, second]);
    onRequest.mockImplementation(() => ({ id }));
    await connect(/^Fingerprint or face/, {
      capabilities: { "0x1": { atomic: { status: "unsupported" } } },
    });
    open.mockClear();
    await act(async () => void (await latest.sendCalls(calls)));
    expect(open).toHaveBeenCalledOnce();
    expect(methods()).toEqual(["wallet_sendCalls"]);
    expect(latest.activity).toEqual([
      expect.objectContaining({ id, title: "Sent 0.1 ETH and 1 more", status: "pending" }),
    ]);
    chain.receipts[first] = "0x1";
    chain.receipts[second] = "0x0";
    await later(4_100);
    expect(latest.activity[0]?.status).toBe("partial");
    expect(methods()).toEqual(["wallet_sendCalls"]);
  });
});

describe("an extension that knows batches", () => {
  let extension: FakeExtension;
  let uninstall: () => void;
  let status: object;

  beforeEach(() => {
    extension = new FakeExtension([me]);
    extension.capabilities = { "0x1": { atomic: { status: "supported" } } };
    status = { status: 100 };
    extension.answer = (method) => (method === "wallet_sendCalls" ? { id: "0x77" } : status);
    uninstall = extension.install();
  });
  afterEach(() => uninstall());

  it("does it with one transaction, and is asked how that went", async () => {
    render(<App />);
    fireEvent.click(screen.getByRole("button", { name: "Connect wallet" }));
    fireEvent.click(await screen.findByRole("button", { name: "Fox" }));
    await waitFor(() => expect(latest.status).toBe("connected"));
    const approve = encodeFunctionData({
      abi: erc20Abi,
      functionName: "approve",
      args: [friend as `0x${string}`, 5n],
    });
    let id = "";
    await act(async () => {
      const batch = [
        { to: usdc, data: approve },
        { to: friend, data: "0xdeadbeef" },
      ];
      id = await latest.sendCalls(batch, { isAtomic: true });
    });
    expect(id).toBe("0x77");
    await waitFor(() => expect(latest.activity[0]?.title).toBe("Approved USDC and 1 more"));
    expect(latest.activity[0]).toMatchObject({ id, transactions: [], status: "pending" });
    // Nobody knows its transaction yet.
    fireEvent.click(screen.getByRole("button", { name: /^Connected account/ }));
    fireEvent.click(screen.getByRole("button", { name: /^Activity/ }));
    expect(screen.queryByRole("link")).toBeNull();

    // The user is on another network meanwhile, and is not asked to switch back.
    act(() => extension.pick(10));
    const asked = extension.calls.length;
    await later(4_100);
    status = { status: 200, receipts: [{ transactionHash: first }] };
    await later(4_100);
    expect(latest.activity[0]).toMatchObject({ status: "confirmed", transactions: [first] });
    expect(screen.getByRole("link").getAttribute("href")).toContain(first);
    const questions = extension.calls.slice(asked).map(({ method }) => method);
    expect(new Set(questions)).toEqual(new Set(["wallet_getCallsStatus"]));
  });
});
