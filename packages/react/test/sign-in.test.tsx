// @vitest-environment jsdom
import { createSignInMessage, openPairing, type Proposal } from "@jabat/core";
import { createNonce, verifySignIn } from "@jabat/core/sign-in";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { type ReactElement, StrictMode } from "react";
import type { Hex } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRelay } from "../../core/test/memory-relay.ts";
import { ConnectButton, type JabatConfig, JabatProvider, useJabat } from "../src/index.ts";
import { FakeExtension } from "./fake-extension.ts";

const [first, second] = [
  privateKeyToAccount(generatePrivateKey()),
  privateKeyToAccount(generatePrivateKey()),
];
/** Signs the first parameter of `personal_sign`. */
const sign = (params: unknown, owner = first) => {
  const [raw] = params as [Hex];
  return owner.signMessage({ message: { raw } });
};
const [ethereum, optimism] = ["eip155:1", "eip155:10"];

/** The app's server. It keeps one visitor, with the last nonce that it gave out. */
class Server {
  nonce: string | null = null;
  address: string | null = null;
  readonly log: string[] = [];

  readonly signIn = {
    getNonce: async (): Promise<string> => {
      this.log.push("nonce");
      this.nonce = createNonce();
      return this.nonce;
    },
    verify: async (proof: { message: string; signature: string }): Promise<boolean> => {
      this.log.push("verify");
      expect(Object.keys(proof)).toEqual(["message", "signature"]);
      const nonce = this.nonce ?? "";
      this.nonce = null;
      try {
        const { address } = await verifySignIn({ ...proof, nonce, domain: "localhost:3000" });
        this.address = address;
        return true;
      } catch {
        return false;
      }
    },
    getSession: async (): Promise<string | null> => {
      this.log.push("session");
      return this.address;
    },
    signOut: async (): Promise<void> => {
      await new Promise((resolve) => setTimeout(resolve, 5));
      this.log.push("sign-out");
      this.address = null;
      this.nonce = null;
    },
  };
}

let server: Server;
let relay: MemoryRelay;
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
  server = new Server();
  relay = new MemoryRelay();
  config = {
    relayUrl: "wss://relay.example",
    metadata: { name: "Example", url: "https://app.example" },
    chains: [ethereum, optimism],
    signIn: server.signIn,
    connectTransport: relay.connect,
  };
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const button = (name: string | RegExp) => screen.getByRole("button", { name });
const press = (name: string | RegExp) => fireEvent.click(button(name));
const waitForStatus = (status: string) => waitFor(() => expect(latest.signInStatus).toBe(status));

async function openCode(): Promise<Proposal> {
  press("Connect wallet");
  await waitFor(() => expect(latest.uri).not.toBeNull());
  return openPairing(latest.uri ?? "", { connectTransport: relay.connect });
}

/** What a wallet signs along with the connection. */
async function proofFor(
  proposal: Proposal,
  owner = first,
  account = `${ethereum}:${owner.address}`,
) {
  if (!proposal.signIn) throw new Error("The app does not ask to sign in");
  const message = createSignInMessage({ ...proposal.signIn, account });
  return { message, signature: await owner.signMessage({ message }) };
}

const accounts = [ethereum, optimism].flatMap((chain) => [
  `${chain}:${first.address}`,
  `${chain}:${second.address}`,
]);

describe("a wallet that signs in while connecting", () => {
  it("takes one approval, for the account that it signed with", async () => {
    render(<App />);
    const proposal = await openCode();
    expect(proposal.signIn).toMatchObject({ domain: "localhost:3000" });
    const onRequest = vi.fn();
    const signIn = await proofFor(proposal, second, `${optimism}:${second.address}`);
    await act(async () => void (await proposal.approve({ accounts, onRequest, signIn })));
    await waitForStatus("signed-in");
    expect(latest).toMatchObject({ address: second.address, chainId: optimism });
    expect(server.address).toBe(second.address);
    expect(server.log).toEqual(["nonce", "verify"]);
    expect(onRequest).not.toHaveBeenCalled();
    expect(screen.queryByRole("dialog")).toBeNull();
    press(/^Connected account/);
    expect(screen.getByText("Signed in")).toBeDefined();
  });

  it("is not signed in if the server refuses, and can try again", async () => {
    render(<App />);
    const proposal = await openCode();
    const { message } = await proofFor(proposal);
    const signIn = { ...(await proofFor(proposal, second)), message };
    const onRequest = vi.fn(({ params }) => sign(params));
    await act(async () => void (await proposal.approve({ accounts, onRequest, signIn })));
    expect((await screen.findByRole("alert")).textContent).toContain("could not check");
    expect(latest).toMatchObject({ status: "connected", signInStatus: "signed-out" });
    expect(server.address).toBeNull();
    press("Try again");
    await waitForStatus("signed-in");
    // The server forgot the first nonce, so there has to be another.
    expect(server.log).toEqual(["nonce", "verify", "nonce", "verify"]);
  });
});

describe("a wallet that only connects", () => {
  let onRequest: ReturnType<typeof vi.fn<(request: { params?: unknown }) => unknown>>;

  beforeEach(() => {
    onRequest = vi.fn(({ params }) => sign(params));
  });

  async function connect(): Promise<void> {
    render(<App />);
    const proposal = await openCode();
    await act(async () => void (await proposal.approve({ accounts, onRequest })));
    await waitFor(() => expect(latest.status).toBe("connected"));
  }

  it("is asked to sign afterwards", async () => {
    await connect();
    expect(latest.signInStatus).toBe("signed-out");
    expect(screen.getByRole("dialog", { name: "Sign in" })).toBeDefined();
    fireEvent.click(screen.getAllByRole("button", { name: "Sign in" }).at(-1) as HTMLElement);
    await waitForStatus("signed-in");
    expect(onRequest).toHaveBeenCalledOnce();
    expect(onRequest.mock.lastCall?.[0]).toMatchObject({
      chainId: ethereum,
      method: "personal_sign",
      params: [expect.stringMatching(/^0x/), first.address],
    });
    // The nonce of the pairing was still good.
    expect(server.log).toEqual(["nonce", "verify"]);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(button(/^Connected account/)).toBeDefined();
  });

  it("is disconnected when the user does not want to", async () => {
    await connect();
    press("Disconnect");
    expect(latest.status).toBe("disconnected");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(button("Connect wallet")).toBeDefined();

    const proposal = await openCode();
    await act(async () => void (await proposal.approve({ accounts, onRequest })));
    await waitFor(() => expect(latest.status).toBe("connected"));
    press("Close");
    expect(latest.status).toBe("disconnected");
  });

  it("can decline once and accept later", async () => {
    onRequest.mockImplementationOnce(() => {
      throw Object.assign(new Error("No"), { code: 4001 });
    });
    await connect();
    await act(() => latest.signIn());
    expect(latest.signInStatus).toBe("signed-out");
    press("Try again");
    await waitForStatus("signed-in");
  });

  it("stays connected without it if the app allows that", async () => {
    config = { ...config, signIn: { ...server.signIn, isRequired: false } };
    await connect();
    press("Not now");
    expect(latest).toMatchObject({ status: "connected", signInStatus: "signed-out" });
    expect(screen.queryByRole("dialog")).toBeNull();

    press(/^Connected account/);
    press(/^Sign in/);
    press("Sign in");
    await waitForStatus("signed-in");
    expect(screen.getByText("Signed in")).toBeDefined();
    expect(screen.getByRole("dialog", { name: "Account" })).toBeDefined();
  });

  it("can connect while the server is away", async () => {
    const getNonce = vi.fn(async (): Promise<string> => {
      throw new Error("offline");
    });
    config = { ...config, signIn: { ...server.signIn, getNonce } };
    await connect();
    await act(() => latest.signIn());
    expect((await screen.findByRole("alert")).textContent).toContain("Try again in a moment");
    expect(onRequest).not.toHaveBeenCalled();
    getNonce.mockImplementation(server.signIn.getNonce);
    press("Try again");
    await waitForStatus("signed-in");
  });

  it("is signed out on the server together with the connection", async () => {
    await connect();
    await act(() => latest.signIn());
    act(() => latest.disconnect());
    expect(latest).toMatchObject({ status: "disconnected", signInStatus: "unavailable" });
    await waitFor(() => expect(server.address).toBeNull());
    // The next nonce has to come after that, because signing out may forget it.
    await openCode();
    expect(server.log.slice(-2)).toEqual(["sign-out", "nonce"]);
    expect(server.nonce).not.toBeNull();
  });

  it("can sign out and stay connected", async () => {
    await connect();
    await act(() => latest.signIn());
    press(/^Connected account/);
    press("Settings");
    press(/^Sign out/);
    expect(latest).toMatchObject({ status: "connected", signInStatus: "signed-out" });
    await waitFor(() => expect(server.address).toBeNull());
    expect(button("Sign in")).toBeDefined();
  });

  it("has to sign in again for another account, but not for another network", async () => {
    await connect();
    await act(() => latest.signIn());
    await act(() => latest.switchChain(optimism));
    expect(latest.signInStatus).toBe("signed-in");
    act(() => latest.selectAccount(second.address));
    expect(latest.signInStatus).toBe("signed-out");
    await waitFor(() => expect(server.address).toBeNull());
  });

  it("never counts a signature for the account from before", async () => {
    // This server is of no help: it still takes the old nonce.
    const signOut = async () => {
      server.address = null;
    };
    config = { ...config, signIn: { ...server.signIn, signOut } };
    let answer = (_: unknown): void => {};
    onRequest.mockImplementation(
      () =>
        new Promise((resolve) => {
          answer = resolve;
        }),
    );
    await connect();
    act(() => void latest.signIn());
    await waitFor(() => expect(onRequest).toHaveBeenCalled());
    act(() => latest.selectAccount(second.address));
    const signature = sign(onRequest.mock.lastCall?.[0].params);
    await act(async () => answer(await signature));
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
    expect(latest).toMatchObject({ address: second.address, signInStatus: "signed-out" });
    expect(server.address).toBeNull();
  });
});

describe("after a reload", () => {
  async function connectAndLeave(): Promise<void> {
    const { unmount } = render(<App />);
    const proposal = await openCode();
    const signIn = await proofFor(proposal);
    await act(async () => {
      await proposal.approve({ accounts, onRequest: () => null, signIn });
    });
    await waitForStatus("signed-in");
    unmount();
    server.log.length = 0;
  }

  it("is still signed in if the server says so", async () => {
    await connectAndLeave();
    render(<App />);
    expect(latest).toMatchObject({ status: "connected", signInStatus: "checking" });
    // The account does not flicker while the server thinks.
    expect(button(/^Connected account/)).toBeDefined();
    await waitForStatus("signed-in");
    expect(new Set(server.log)).toEqual(new Set(["session"]));
  });

  it("has to sign in again if the server forgot, or knows someone else", async () => {
    await connectAndLeave();
    for (const address of [null, second.address]) {
      server.address = address;
      const { unmount } = render(<App />);
      await waitForStatus("signed-out");
      expect(button("Sign in")).toBeDefined();
      expect(screen.queryByRole("dialog")).toBeNull();
      unmount();
    }
    // Someone else may be at work in another tab.
    expect(server.address).toBe(second.address);
  });

  it("is not signed in while the server cannot be asked", async () => {
    await connectAndLeave();
    const getSession = () => Promise.reject(new Error("offline"));
    config = { ...config, signIn: { ...server.signIn, getSession } };
    render(<App />);
    await waitForStatus("signed-out");
  });

  it("follows what happened elsewhere when the user comes back to the tab", async () => {
    await connectAndLeave();
    render(<App />);
    await waitForStatus("signed-in");
    const comeBack = () => act(() => void document.dispatchEvent(new Event("visibilitychange")));
    server.address = null;
    await comeBack();
    await waitForStatus("signed-out");
    server.address = first.address;
    await comeBack();
    await waitForStatus("signed-in");
  });
});

describe("an extension", () => {
  let extension: FakeExtension;
  let uninstall: () => void;

  beforeEach(() => {
    extension = new FakeExtension([first.address, second.address]);
    extension.answer = (_, params) => {
      const [, address] = params as string[];
      return sign(params, address === first.address ? first : second);
    };
    uninstall = extension.install();
  });
  afterEach(() => uninstall());

  it("signs in after connecting, and again when the user switches accounts in it", async () => {
    render(<App />);
    press("Connect wallet");
    fireEvent.click(await screen.findByRole("button", { name: "Fox" }));
    await waitFor(() => expect(latest.status).toBe("connected"));
    fireEvent.click(screen.getAllByRole("button", { name: "Sign in" }).at(-1) as HTMLElement);
    await waitForStatus("signed-in");
    act(() => extension.share([second.address, first.address]));
    expect(latest).toMatchObject({ address: second.address, signInStatus: "signed-out" });
    press("Sign in");
    fireEvent.click(screen.getAllByRole("button", { name: "Sign in" }).at(-1) as HTMLElement);
    await waitForStatus("signed-in");
    expect(server.address).toBe(second.address);
    act(() => latest.disconnect());
    await waitFor(() => expect(server.address).toBeNull());
  });
});

it("an app without sign-in never mentions it", async () => {
  const { signIn: _, ...rest } = config;
  config = rest;
  render(<App />);
  const proposal = await openCode();
  expect(proposal.signIn).toBeNull();
  await act(async () => void (await proposal.approve({ accounts, onRequest: () => null })));
  await waitFor(() => expect(latest.status).toBe("connected"));
  expect(latest.signInStatus).toBe("unavailable");
  expect(screen.queryByRole("dialog")).toBeNull();
  await expect(latest.signIn()).rejects.toThrow("no signIn");
});
