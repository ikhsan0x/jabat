import type { BrowserContext, CDPSession, Page } from "@playwright/test";
import type { Demo } from "./demo.ts";

const READER = {
  protocol: "ctap2",
  ctap2Version: "ctap2_1",
  transport: "internal",
  hasResidentKey: true,
  hasUserVerification: true,
  hasPrf: true,
  isUserVerified: true,
  automaticPresenceSimulation: true,
  defaultBackupEligibility: true,
  defaultBackupState: true,
} as const;

/** A fingerprint reader that always recognises the user. It is gone when its window closes. */
export class FingerprintReader {
  readonly #session: CDPSession;
  readonly #id: string;

  private constructor(session: CDPSession, id: string) {
    this.#session = session;
    this.#id = id;
  }

  /** Passkeys of one that is not synced stay on the device, like those of Windows Hello. */
  static async addTo(page: Page, { isSynced = true } = {}): Promise<FingerprintReader> {
    const session = await page.context().newCDPSession(page);
    await session.send("WebAuthn.enable");
    const { authenticatorId } = await session.send("WebAuthn.addVirtualAuthenticator", {
      options: {
        ...READER,
        defaultBackupEligibility: isSynced,
        defaultBackupState: isSynced,
      },
    });
    return new FingerprintReader(session, authenticatorId);
  }

  async countPasskeys(): Promise<number> {
    const { credentials } = await this.#session.send("WebAuthn.getCredentials", {
      authenticatorId: this.#id,
    });
    return credentials.length;
  }

  /** Plugs in a security key, which can hold a passkey as well. */
  async addSecurityKey(): Promise<void> {
    await this.#session.send("WebAuthn.addVirtualAuthenticator", {
      options: {
        ...READER,
        transport: "usb",
        defaultBackupEligibility: false,
        defaultBackupState: false,
      },
    });
  }
}

/**
 * Keeps the window of the wallet open when it wants to close, because the fingerprint reader would be
 * gone as well. {@link wantedToClose} tells whether it did.
 */
export async function keepWindowsOpen(context: BrowserContext): Promise<void> {
  await context.addInitScript(() => {
    window.close = () => {
      document.documentElement.dataset.closed = "true";
    };
  });
}

export function wantedToClose(wallet: Page): Promise<boolean> {
  return wallet.evaluate(() => document.documentElement.dataset.closed === "true");
}

/** Opens the fingerprint wallet from the app, in a window with a fingerprint reader. */
export async function openWallet(
  demo: Demo,
  options?: { readonly isSynced: boolean },
): Promise<{ wallet: Page; reader: FingerprintReader }> {
  const [wallet] = await Promise.all([
    demo.page.context().waitForEvent("page"),
    demo.dialog.getByRole("button", { name: /Fingerprint or face/ }).click(),
  ]);
  const reader = await FingerprintReader.addTo(wallet, options);
  return { wallet, reader };
}

export async function createWallet(wallet: Page): Promise<void> {
  await wallet.getByRole("button", { name: "Create with fingerprint" }).click();
}

/** Saves a copy to the cloud with this name, and goes back to the overview. */
export async function saveCopy(wallet: Page, cloud: string): Promise<void> {
  await wallet.getByRole("button", { name: /^Backup/ }).click();
  await wallet.getByRole("button", { name: `Save to ${cloud}` }).click();
  await wallet.getByRole("button", { name: "Save again" }).waitFor();
  await wallet.getByRole("button", { name: "Back" }).click();
  await wallet.getByText(`In ${cloud}`).waitFor();
}

/** Asks the cloud for wallets, on a device that has none. */
export async function lookInCloud(wallet: Page, cloud: string): Promise<void> {
  await wallet.getByRole("button", { name: "Other ways" }).click();
  await wallet.getByRole("button", { name: `Continue with ${cloud}` }).click();
}

export async function approveConnection(wallet: Page): Promise<void> {
  await wallet.getByRole("button", { name: "Connect", exact: true }).click();
}

export function addressOf(wallet: Page): Promise<string> {
  return wallet.locator("code.address").innerText();
}

/** Creates a wallet, connects it, and signs in, which is all one step for the user. */
export async function connectWithFingerprint(demo: Demo): Promise<Page> {
  await keepWindowsOpen(demo.page.context());
  await demo.openWallets();
  const { wallet } = await openWallet(demo);
  await createWallet(wallet);
  await approveConnection(wallet);
  await demo.page.getByText("You are signed in.").waitFor();
  await demo.dialog.waitFor({ state: "detached" });
  return wallet;
}
