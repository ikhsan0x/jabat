// @vitest-environment jsdom
import { openPairing } from "@jabat/core";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { type ReactElement, StrictMode } from "react";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRelay } from "../../core/test/memory-relay.ts";
import { ConnectButton, type JabatConfig, JabatProvider, useJabat } from "../src/index.ts";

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
    await expect(scan(uri)).rejects.toMatchObject({ code: "peer_offline" });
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

  it("closes the connection when the provider unmounts", async () => {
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
    await screen.findByText("Approve the connection in Fake.");
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    await act(async () => approve([address]));
    expect(latest.status).toBe("disconnected");
    uninstall();
  });
});

it("renders on a server", () => {
  expect(renderToString(<App />)).toContain("Connect wallet");
});
