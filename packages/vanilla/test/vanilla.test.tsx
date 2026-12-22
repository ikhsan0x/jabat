// @vitest-environment jsdom
import { openPairing } from "@jabat/core";
import { act, fireEvent, screen, waitFor } from "@testing-library/preact";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRelay } from "../../core/test/memory-relay.ts";
import { createJabat, type Jabat, type JabatConfig, type JabatState } from "../src/index.tsx";

const address = `0x${"1".repeat(40)}`;
const account = `eip155:1:${address}`;
const request = { chainId: "eip155:1", method: "personal_sign" };

let relay: MemoryRelay;
let config: JabatConfig;
let jabat: Jabat;
let place: HTMLElement;

beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function () {
    this.open = false;
  };
  localStorage.clear();
  document.body.innerHTML = '<div id="wallet"></div>';
  place = document.querySelector("#wallet") as HTMLElement;
  relay = new MemoryRelay();
  config = {
    relayUrl: "wss://relay.example",
    metadata: { name: "Example", url: "https://app.example" },
    chains: ["eip155:1"],
    connectTransport: relay.connect,
  };
  jabat = createJabat(config);
});

afterEach(async () => {
  await act(() => jabat.destroy());
  vi.unstubAllGlobals();
});

/** Approves the pairing whose QR code is on the screen. */
async function approve(onRequest: () => unknown = () => "signed"): Promise<void> {
  await waitFor(() => expect(jabat.getState().uri).not.toBeNull());
  const uri = jabat.getState().uri ?? "";
  const proposal = await openPairing(uri, { connectTransport: relay.connect });
  await act(async () => void (await proposal.approve({ accounts: [account], onRequest })));
  await waitFor(() => expect(jabat.getState().status).toBe("connected"));
}

const dialog = () => screen.queryByRole("dialog");

describe("createJabat", () => {
  it("connects with the button, and shows the account in its place", async () => {
    await act(() => void jabat.mountButton(place, { label: "Sign in" }));
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    await approve();
    const button = await screen.findByRole("button", { name: `Connected account ${address}` });
    expect(place.contains(button)).toBe(true);
    await waitFor(() => expect(dialog()).toBeNull());
    await expect(jabat.getState().session?.request(request)).resolves.toBe("signed");
  });

  it("tells listeners the state, at once and whenever it changes", async () => {
    const states: JabatState["status"][] = [];
    const listener = vi.fn(({ status }: JabatState) => states.push(status));
    const stop = jabat.subscribe(listener);
    expect(states).toEqual(["disconnected"]);
    await act(() => jabat.open());
    await approve();
    expect(new Set(states)).toEqual(new Set(["disconnected", "connecting", "connected"]));
    expect(jabat.getState().address).toBe(address);
    stop();
    listener.mockClear();
    await act(() => jabat.disconnect());
    expect(listener).not.toHaveBeenCalled();
    expect(jabat.getState().status).toBe("disconnected");
  });

  it("works without a button: the modal closes by itself, and then shows the account", async () => {
    await act(() => jabat.open());
    expect(dialog()?.textContent).toContain("Connect a wallet");
    await approve();
    await waitFor(() => expect(dialog()).toBeNull());

    await act(() => jabat.open());
    expect(dialog()?.textContent).toContain("Your account");
    await act(() => jabat.open("receive"));
    expect(screen.getAllByRole("dialog")).toHaveLength(1);
    expect(dialog()?.textContent).toContain(address);
    await act(() => jabat.close());
    expect(dialog()).toBeNull();
    // Nothing is left behind next to the element of the page itself.
    expect(document.body.children).toHaveLength(1);
  });

  it("closes the account window when the connection ends", async () => {
    await act(() => jabat.open());
    await approve();
    await act(() => jabat.open());
    fireEvent.click(screen.getByRole("button", { name: "Disconnect" }));
    await waitFor(() => expect(dialog()).toBeNull());
  });

  it("gives up the pairing when the modal is closed", async () => {
    await act(() => jabat.open());
    await waitFor(() => expect(jabat.getState().uri).not.toBeNull());
    await act(() => jabat.close());
    await waitFor(() => expect(jabat.getState().status).toBe("disconnected"));
  });

  it("asks for a click when the passkey wallet is blocked and there is no button", async () => {
    await act(() => jabat.destroy());
    const open = vi.fn((): object | null => ({ focus: () => {}, location: { href: "" } }));
    vi.stubGlobal("open", open);
    jabat = createJabat({ ...config, passkeyWallet: { name: "Finger", url: "https://w.example" } });
    await act(() => void jabat.connect("passkey"));
    await approve(() => new Promise(() => {}));
    open.mockReturnValue(null);
    void jabat
      .getState()
      .session?.request(request)
      .catch(() => {});
    expect(await screen.findByRole("button", { name: "Open wallet" })).toBeDefined();
  });

  it("comes back to the session after a reload, unlike after a disconnect", async () => {
    await act(() => jabat.open());
    await approve();
    await act(() => jabat.destroy());
    jabat = createJabat(config);
    expect(jabat.getState()).toMatchObject({ status: "connected", address });
    await act(() => jabat.disconnect());
    jabat.destroy();
    jabat = createJabat(config);
    expect(jabat.getState().status).toBe("disconnected");
  });

  it("removes everything it put into the page", async () => {
    await act(() => void jabat.mountButton(place));
    await act(() => jabat.open());
    await act(() => jabat.destroy());
    expect(document.body.innerHTML).toBe('<div id="wallet"></div>');
  });
});
