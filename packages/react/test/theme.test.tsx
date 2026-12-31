// @vitest-environment jsdom
import { openPairing } from "@jabat/core";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { type ReactElement, StrictMode } from "react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { MemoryRelay } from "../../core/test/memory-relay.ts";
import { ConnectButton, type JabatConfig, JabatProvider, useJabat } from "../src/index.ts";
import { FakeExtension } from "./fake-extension.ts";

const account = `eip155:1:0x${"1".repeat(40)}`;

let config: JabatConfig;
let relay: MemoryRelay;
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
  relay = new MemoryRelay();
  config = {
    relayUrl: "wss://relay.example",
    metadata: { name: "Example", url: "https://app.example" },
    chains: ["eip155:1"],
    connectTransport: relay.connect,
  };
});

afterEach(cleanup);

const press = (name: string | RegExp) => fireEvent.click(screen.getByRole("button", { name }));
const themeInUse = () => screen.getByRole("dialog").getAttribute("data-jabat-theme");
const settings = () => screen.queryByRole("button", { name: "Settings" });
const offered = () =>
  [...document.querySelectorAll(".jabat-theme")].map(({ textContent }) => textContent);

async function connect(): Promise<void> {
  press("Connect wallet");
  await waitFor(() => expect(latest.uri).not.toBeNull());
  const proposal = await openPairing(latest.uri ?? "", { connectTransport: relay.connect });
  await act(() => proposal.approve({ accounts: [account], onRequest: () => null }));
  await waitFor(() => expect(latest.status).toBe("connected"));
}

describe("the theme", () => {
  it("is that of the app until the user chooses one, before connecting or after", async () => {
    render(<App />);
    press("Connect wallet");
    expect(themeInUse()).toBe("auto");
    press("Settings");
    expect(offered()).toHaveLength(7);
    expect(screen.getByRole("button", { name: "Automatic" }).ariaPressed).toBe("true");
    press("Midnight");
    expect(themeInUse()).toBe("midnight");
    expect(screen.getByRole("button", { name: "Midnight" }).ariaPressed).toBe("true");
    expect(screen.getByRole("button", { name: "Automatic" }).ariaPressed).toBe("false");
    press("Close");

    await connect();
    press(/^Connected account/);
    expect(themeInUse()).toBe("midnight");
    press("Settings");
    press("Sogan");
    expect(themeInUse()).toBe("sogan");
  });

  it("stays after a reload, and after disconnecting", async () => {
    const { unmount } = render(<App />);
    await connect();
    press(/^Connected account/);
    press("Settings");
    press("Senja");
    act(() => latest.disconnect());
    unmount();
    render(<App />);
    press("Connect wallet");
    expect(themeInUse()).toBe("senja");
  });

  it("follows other tabs", () => {
    render(<App />);
    press("Connect wallet");
    localStorage.setItem("jabat.theme", "rimba");
    const change = { key: "jabat.theme", storageArea: localStorage };
    act(() => void window.dispatchEvent(new StorageEvent("storage", change)));
    expect(themeInUse()).toBe("rimba");
  });

  it.each([
    ["is missing", null],
    [
      "is blocked",
      {
        getItem: () => {
          throw new Error("blocked");
        },
        setItem: () => {
          throw new Error("blocked");
        },
        removeItem: () => {},
      },
    ],
  ])("still changes when the storage %s", (_, storage) => {
    config = { ...config, storage };
    render(<App />);
    press("Connect wallet");
    press("Settings");
    press("Dark");
    expect(themeInUse()).toBe("dark");
  });

  it("ignores a stored one that does not exist", () => {
    localStorage.setItem("jabat.theme", "constructor");
    render(<App />);
    press("Connect wallet");
    expect(themeInUse()).toBe("auto");
  });
});

describe("the choice of themes", () => {
  it("leaves alone what goes on in the connect window", async () => {
    const extension = new FakeExtension([]);
    // The user takes their time to approve.
    extension.provider.request = () => new Promise(() => {});
    const uninstall = extension.install();
    render(<App />);
    press("Connect wallet");
    press("Fox");
    await screen.findByText("Approve in Fox");
    press("Settings");
    expect(screen.queryByText("Approve in Fox")).toBeNull();
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Details");
    expect(screen.getByRole("button", { name: "Fox" }).ariaPressed).toBe("false");
    press("Dark");
    expect(latest.status).toBe("connecting");
    press("Back");
    expect(screen.getByText("Approve in Fox")).toBeDefined();
    press("Settings");
    press("Settings");
    expect(screen.getByText("Approve in Fox")).toBeDefined();
    press("Settings");
    press(/^Phone wallet/);
    expect(offered()).toEqual([]);
    uninstall();
  });

  it("offers what the app wants, in its order, and always the default", () => {
    config = { ...config, theme: { default: "rimba", choices: ["dark", "light"] } };
    render(<App />);
    press("Connect wallet");
    expect(themeInUse()).toBe("rimba");
    press("Settings");
    expect(offered()).toEqual(["Rimba", "Dark", "Light"]);
  });

  it.each([
    ["the app offers none", { default: "midnight", choices: [] }],
    ["there is only one", { default: "midnight", choices: ["midnight"] }],
  ] as const)("is not there when %s", async (_, theme) => {
    localStorage.setItem("jabat.theme", "sogan");
    config = { ...config, theme };
    render(<App />);
    press("Connect wallet");
    expect(themeInUse()).toBe("midnight");
    expect(settings()).toBeNull();
    press("Close");
    await connect();
    press(/^Connected account/);
    expect(settings()).toBeNull();
    expect(within(screen.getByRole("dialog")).queryByText("Theme")).toBeNull();
  });
});
