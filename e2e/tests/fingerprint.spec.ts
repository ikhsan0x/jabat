import type { Page } from "@playwright/test";
import { recoverMessageAddress } from "viem";
import { Demo } from "../support/demo.ts";
import {
  addressOf,
  approveConnection,
  connectWithFingerprint,
  createWallet,
  FingerprintReader,
  keepWindowsOpen,
  lookInCloud,
  openWallet,
  saveCopy,
  wantedToClose,
} from "../support/fingerprint.ts";
import { phone } from "../support/screen.ts";
import { expect, test } from "../support/test.ts";

let demo: Demo;

test.beforeEach(({ page }) => {
  demo = new Demo(page);
});

/** Opens the settings of the connected wallet in the app, which lead to its window. */
const openSetting = async (name: RegExp): Promise<void> => {
  if (!(await demo.dialog.isVisible())) await demo.account.click();
  const setting = demo.dialog.getByRole("button", { name });
  if (!(await setting.isVisible())) {
    await demo.dialog.getByRole("button", { name: "Settings" }).click();
  }
  await setting.click();
};

const readPhrase = async (wallet: Page): Promise<string[]> => {
  await wallet.getByRole("button", { name: "Show with fingerprint" }).click();
  const words = wallet.locator(".phrase li");
  await expect(words).toHaveCount(12);
  return words.allInnerTexts();
};

test("creates a wallet, connects it, and signs", async ({ context, page }) => {
  await keepWindowsOpen(context);
  await demo.openWallets();
  const { wallet, reader } = await openWallet(demo);
  await expect(demo.dialog.getByText("Continue in the other window")).toBeVisible();
  await expect(wallet.getByText(/wants to connect/)).toBeVisible();
  expect(new URL(wallet.url()).hash, "the secret link is gone from the address").toBe("");
  await createWallet(wallet);
  await expect(wallet.getByRole("heading", { name: /Connect to/ })).toBeVisible();
  expect(await reader.countPasskeys()).toBe(1);
  await approveConnection(wallet);
  await expect(demo.account).toBeVisible();
  await expect.poll(() => wantedToClose(wallet)).toBe(true);

  const address = await addressOf(wallet);
  const message = "Hello from a fingerprint";
  await demo.dialog.waitFor({ state: "detached" });
  await demo.sign(message);
  await wallet.getByRole("button", { name: "Approve" }).click();
  const signature = await demo.readSignature();
  expect(await recoverMessageAddress({ message, signature })).toBe(address);
  expect(context.pages(), "the same window is used again").toHaveLength(2);
  await expect(page.getByText("You are signed in.")).toBeVisible();
});

test("can try again when the finger was not recognised, and can decline", async ({ page }) => {
  const wallet = await connectWithFingerprint(demo);
  await demo.sign("Again");
  const approve = wallet.getByRole("button", { name: "Approve" });
  await approve.waitFor();
  await wallet.evaluate(() => {
    const { credentials } = navigator;
    credentials.get = () => {
      Reflect.deleteProperty(credentials, "get");
      return Promise.reject(new DOMException("No finger", "NotAllowedError"));
    };
  });
  await approve.click();
  await expect(wallet.getByText(/fingerprint was not used/)).toBeVisible();
  await approve.click();
  await expect(page.getByText(/^Signature: 0x/)).toBeVisible();

  await demo.sign("No");
  await wallet.getByRole("button", { name: "Decline" }).click();
  await expect(page.getByText("Not signed: The user declined")).toBeVisible();
});

test("opens the same wallet with another passkey", async () => {
  await keepWindowsOpen(demo.page.context());
  await demo.openWallets();
  const { wallet, reader } = await openWallet(demo);
  await createWallet(wallet);
  await approveConnection(wallet);
  await expect(demo.account).toBeVisible();
  await openSetting(/^Recovery phrase/);
  const phrase = await readPhrase(wallet);
  await wallet.getByRole("button", { name: "I have written it down" }).click();

  await openSetting(/^Passkeys/);
  const add = wallet.getByRole("button", { name: "Add a passkey" });
  await add.click();
  await expect(wallet.getByText(/has a passkey for the wallet already/)).toBeVisible();
  await reader.addSecurityKey();
  await add.click();
  const passkeys = wallet.locator(".passkeys li");
  await expect(passkeys).toHaveCount(2);
  await wallet.getByRole("button", { name: "Remove" }).first().click();
  await expect(passkeys).toHaveCount(1);

  await wallet.getByRole("button", { name: "Back" }).click();
  await wallet.getByRole("button", { name: /^Recovery phrase/ }).click();
  expect(await readPhrase(wallet)).toEqual(phrase);
});

test("brings a wallet back with nothing but the fingerprint", async () => {
  const wallet = await connectWithFingerprint(demo);
  const address = await addressOf(wallet);
  await expect(wallet.getByText("In your passkey")).toBeVisible();
  await expect(wallet.getByRole("alert")).toHaveCount(0);

  // A new device has the passkey, and nothing else.
  await wallet.evaluate(() => localStorage.clear());
  await wallet.reload();
  await wallet.getByRole("button", { name: "I have a wallet" }).click();
  await expect(wallet.locator("code.address")).toHaveText(address);
  await expect(wallet.getByText("In your passkey")).toBeVisible();
});

test("brings a wallet back from the cloud, and from its phrase", async () => {
  const wallet = await connectWithFingerprint(demo);
  const address = await addressOf(wallet);
  await openSetting(/^Recovery phrase/);
  const phrase = await readPhrase(wallet);
  await wallet.getByRole("button", { name: "I have written it down" }).click();
  const stored = await wallet.evaluate(() => JSON.stringify(localStorage));
  for (const word of phrase.filter(({ length }) => length > 6)) {
    expect(stored, "the phrase is not in the storage").not.toMatch(new RegExp(`\\b${word}\\b`));
  }

  await wallet.getByRole("button", { name: "Back" }).click();
  await saveCopy(wallet, "Demo cloud");
  await wallet.getByRole("button", { name: /^Backup/ }).click();
  await wallet.getByRole("button", { name: "Remove wallet" }).click();
  await lookInCloud(wallet, "Demo cloud");
  await expect(wallet.getByRole("heading", { name: "Welcome back" })).toBeVisible();
  await wallet.getByRole("button", { name: "Open with fingerprint" }).click();
  await expect(wallet.locator("code.address")).toHaveText(address);

  await wallet.evaluate(() => localStorage.clear());
  await wallet.reload();
  await lookInCloud(wallet, "Demo cloud");
  await expect(wallet.getByText("There is no wallet in Demo cloud")).toBeVisible();
  await wallet.getByRole("button", { name: "Use a recovery phrase" }).click();
  const input = wallet.getByLabel(/Type the twelve words/);
  const open = wallet.getByRole("button", { name: /Open and add/ });
  await input.fill("these are not the words");
  await open.click();
  await expect(wallet.getByText(/not a valid recovery phrase/)).toBeVisible();
  await input.fill(phrase.join(" "));
  await open.click();
  await expect(wallet.locator("code.address")).toHaveText(address);
  await expect(wallet.getByRole("alert"), "its new passkey is no backup").toBeVisible();
});

test("still opens the wallet when the browser blocks windows", async ({ page }) => {
  await page.addInitScript(() => {
    const open = window.open.bind(window);
    const state = window as unknown as { blocksWindows: boolean };
    window.open = (...args) => (state.blocksWindows ? null : open(...args));
  });
  const block = (isBlocked: boolean): Promise<void> =>
    page.evaluate((value) => {
      (window as unknown as { blocksWindows: boolean }).blocksWindows = value;
    }, isBlocked);

  await keepWindowsOpen(page.context());
  await demo.openWallets();
  await block(true);
  await demo.dialog.getByRole("button", { name: /Fingerprint or face/ }).click();
  const proceed = demo.dialog.getByRole("button", { name: "Continue" });
  // It is there before the link is, and Jabat tries to open the window only once it has that.
  await expect(proceed).toBeEnabled();
  await block(false);
  const [wallet] = await Promise.all([page.context().waitForEvent("page"), proceed.click()]);
  await FingerprintReader.addTo(wallet);
  await createWallet(wallet);
  await approveConnection(wallet);
  await demo.dialog.waitFor({ state: "detached" });

  await block(true);
  await demo.sign("Blocked");
  await expect(page.getByText("Your wallet is waiting")).toBeVisible();
  await block(false);
  await page.getByRole("button", { name: "Open wallet" }).click();
  await wallet.getByRole("button", { name: "Approve" }).click();
  await expect(page.getByText(/^Signature: 0x/)).toBeVisible();
});

test.describe("on a phone", () => {
  test.use(phone);

  test("warns if there is no backup", async ({ context }) => {
    await keepWindowsOpen(context);
    await demo.openWallets();
    const { wallet } = await openWallet(demo, { isSynced: false });
    await wallet.getByRole("button", { name: "Create with fingerprint" }).tap();
    await approveConnection(wallet);
    await expect(wallet.getByRole("alert")).toBeVisible();
    await expect(demo.account).toBeVisible();
    expect(await wantedToClose(wallet), "stays open to say so").toBe(false);
  });
});

test.describe("with windows that really close", () => {
  test.beforeEach(async ({ context }) => {
    // Virtual readers are gone with their window, so this stands in for one that is a part of the device.
    await context.addInitScript(() => {
      const encode = (bytes: Uint8Array): string =>
        btoa(String.fromCharCode(...bytes))
          .replaceAll("+", "-")
          .replaceAll("/", "_")
          .replaceAll("=", "");
      const createSecret = (id: string): Promise<ArrayBuffer> =>
        crypto.subtle.digest("SHA-256", new TextEncoder().encode(`device ${id}`));
      const { credentials } = navigator;
      // Blank pages have none.
      if (!credentials) return;
      credentials.create = async () => {
        const data = new Uint8Array(55);
        // Present, verified, backed up, and with a credential.
        data[32] = 0x5d;
        return {
          id: encode(crypto.getRandomValues(new Uint8Array(16))),
          response: { getAuthenticatorData: () => data.buffer, getTransports: () => ["internal"] },
          getClientExtensionResults: () => ({ prf: { enabled: true } }),
        } as unknown as Credential;
      };
      credentials.get = async (options) => {
        const [allowed] = options?.publicKey?.allowCredentials ?? [];
        const id = encode(new Uint8Array(allowed?.id as ArrayBuffer));
        const first = await createSecret(id);
        const authenticatorData = new Uint8Array(37);
        // Present, verified, and backed up.
        authenticatorData[32] = 0x1d;
        return {
          id,
          response: { authenticatorData: authenticatorData.buffer, userHandle: null },
          getClientExtensionResults: () => ({ prf: { results: { first } } }),
        } as unknown as Credential;
      };
    });
  });

  const clickForWindow = async (name: string | RegExp): Promise<Page> => {
    const [wallet] = await Promise.all([
      demo.page.context().waitForEvent("page"),
      demo.page.getByRole("button", { name }).click(),
    ]);
    return wallet;
  };

  test("opens a window for each request, and closes it afterwards", async ({ page }) => {
    await demo.openWallets();
    const first = await clickForWindow(/Fingerprint or face/);
    await createWallet(first);
    await Promise.all([first.waitForEvent("close"), approveConnection(first)]);
    await expect(demo.account).toBeVisible();
    await page.getByLabel("Message").fill("Hello");
    for (const _ of [1, 2]) {
      const wallet = await clickForWindow("Sign message");
      const approve = wallet.getByRole("button", { name: "Approve" });
      await Promise.all([wallet.waitForEvent("close"), approve.click()]);
      await expect(page.getByText(/^Signature: 0x/)).toBeVisible();
    }
  });

  test("shows a request only once if the wallet is open in a tab too", async ({
    page,
    context,
  }) => {
    await demo.openWallets();
    const first = await clickForWindow(/Fingerprint or face/);
    await createWallet(first);
    await Promise.all([first.waitForEvent("close"), approveConnection(first)]);
    const tab = await context.newPage();
    await tab.goto("/passkey");
    await expect(tab.getByText("Connected to Jabat demo")).toBeVisible();
    await page.bringToFront();
    const opened = await clickForWindow("Sign message");
    const buttons = [tab, opened].map((wallet) => wallet.getByRole("button", { name: "Approve" }));
    const count = async (): Promise<number> => {
      const counts = await Promise.all(buttons.map((button) => button.count().catch(() => 0)));
      return counts.reduce((sum, value) => sum + value, 0);
    };
    await expect.poll(count).toBe(1);
    // It could still turn up in the other one.
    await page.waitForTimeout(1_000);
    expect(await count()).toBe(1);
    for (const button of buttons) if (await button.count().catch(() => 0)) await button.click();
    await expect(page.getByText(/^Signature: 0x/)).toBeVisible();
  });
});
