// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { type ReactElement, StrictMode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeKisinode } from "../../core/test/fake-kisinode.ts";
import { MemoryRelay } from "../../core/test/memory-relay.ts";
import { ConnectButton, type JabatConfig, JabatProvider, useJabat } from "../src/index.ts";
import { FakeChain } from "./fake-chain.ts";
import { FakeExtension } from "./fake-extension.ts";

const kisinode = "eip155:5474";
const ETHER = 10n ** 18n;
const friend = "kisi7s5X814zEANY2QViXHLhMQWaF4ZcQnrz9";
const friendAddress = "0x4B49534900000000000000000000000000000005";
/** How the wallet of Kisinode writes the account of the fake one. */
const shown = /^kisi[1-9A-HJ-NP-Za-km-z]{33}$/;

let wallet: FakeKisinode;
let chain: FakeChain;
let config: JabatConfig;
let latest: ReturnType<typeof useJabat>;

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
  wallet = new FakeKisinode();
  chain = new FakeChain();
  chain.balances[wallet.account] = 20n * ETHER;
  chain.gas = 782_700n;
  vi.stubGlobal("open", wallet.open);
  vi.stubGlobal("fetch", chain.fetch);
  config = {
    relayUrl: "wss://relay.example",
    metadata: { name: "Example", url: "https://app.example" },
    chains: ["eip155:1", kisinode],
    networks: { [kisinode]: { rpcUrl: "https://kisinode.example" } },
    connectTransport: new MemoryRelay().connect,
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

async function connect(): Promise<void> {
  render(<App />);
  press("Connect wallet");
  press(/^Kisinode/);
  await waitFor(() => expect(latest.status).toBe("connected"));
}

describe("the wallet of Kisinode", () => {
  it("is in the modal, and connects through its window", async () => {
    await connect();
    expect(wallet.windows).toHaveLength(1);
    expect(latest).toMatchObject({ chainId: kisinode, address: wallet.account });
    // People compare it with what their wallet shows, which is not in hex.
    const name = button(/^Connected account/)
      .getAttribute("aria-label")
      ?.split(" ")
      .at(-1);
    expect(name).toMatch(shown);
    press(/^Connected account/);
    expect(await screen.findByText("20 KISI", { selector: ".jabat-balance-line" })).toBeDefined();
    press("Receive");
    expect(screen.getByText(name ?? "", { selector: ".jabat-address" })).toBeDefined();
    press("Back");
    press("Disconnect");
    expect(latest.status).toBe("disconnected");
    await waitFor(() => expect(localStorage).toHaveLength(0));
  });

  it("is not offered to apps that do not use its network", () => {
    config = { ...config, chains: ["eip155:1"] };
    render(<App />);
    press("Connect wallet");
    expect(screen.queryByRole("button", { name: /^Kisinode/ })).toBeNull();
  });

  it("is the only one to choose on its network", async () => {
    const remove = new FakeExtension([friendAddress]).install();
    config = { ...config, chains: [kisinode] };
    render(<App />);
    press("Connect wallet");
    expect(button(/^Kisinode/)).toBeDefined();
    // Neither those that are installed, nor those to install.
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(screen.queryByRole("button", { name: /^Fox/ })).toBeNull();
    expect(screen.queryByText("More wallets")).toBeNull();
    remove();
  });

  it("comes back after a reload, without a window", async () => {
    await connect();
    cleanup();
    render(<App />);
    await waitFor(() => expect(latest.status).toBe("connected"));
    expect(wallet.windows).toHaveLength(1);
  });

  it("says what to do if the browser blocks its window", async () => {
    wallet.isBlocked = true;
    render(<App />);
    press("Connect wallet");
    press(/^Kisinode/);
    expect((await screen.findByRole("alert")).textContent).toContain("blocked the window");
    wallet.isBlocked = false;
    press("Try again");
    await waitFor(() => expect(latest.status).toBe("connected"));
  });

  it("does not mix with extensions", async () => {
    const fox = new FakeExtension([friendAddress]);
    const remove = fox.install();
    render(<App />);
    press("Connect wallet");
    press("Fox");
    await waitFor(() => expect(latest.status).toBe("connected"));
    expect(latest.accounts).toEqual([`eip155:1:${friendAddress}`]);
    press(/^Network/);
    const row = within(screen.getByRole("dialog")).getByRole<HTMLButtonElement>("button", {
      name: /^Kisinode/,
    });
    expect(row.disabled).toBe(true);
    remove();
  });
});

it("KISI can be sent to the address that the wallet shows", async () => {
  const hash = `0x${"ab".repeat(32)}`;
  await connect();
  press(/^Connected account/);
  await screen.findByText("20 KISI", { selector: ".jabat-balance-line" });
  press("Send");
  expect(screen.getByPlaceholderText("Address or name.kisi")).toBeDefined();
  type("To", friend);
  type("Amount", "1.5");
  press("Continue");
  expect(await screen.findByText("1.5 KISI")).toBeDefined();
  expect(screen.getByText(friend)).toBeDefined();
  press("Send");
  await screen.findByText("On its way");
  expect(wallet.calls.at(-1)).toEqual({
    method: "send",
    params: {
      from: wallet.account,
      calls: [{ to: friendAddress, value: "0x14d1120d7b160000", data: "0x" }],
    },
  });
  const link = screen.getByRole("link", { name: "Explorer" });
  expect(link.getAttribute("href")).toBe(`https://kisiscan.kevincode.space/tx/${hash}`);
  expect(latest.activity[0]).toMatchObject({ id: hash, title: "Sent 1.5 KISI" });
});

it("useName finds the name of the user on Kisinode", async () => {
  chain.kisinodeNames.budi = wallet.account as `0x${string}`;
  await connect();
  expect(await screen.findByRole("button", { name: /^Connected account budi\.kisi, kisi/ })).toBe(
    button(/budi/),
  );
});
