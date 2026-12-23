import type { Locator, Page } from "@playwright/test";
import type { BrowserExtension } from "./extension.ts";

/** The app of the demo, and what its users do there. */
export class Demo {
  readonly page: Page;
  readonly dialog: Locator;
  /** The button in the page, once connected. */
  readonly account: Locator;
  readonly connectButton: Locator;

  constructor(page: Page) {
    this.page = page;
    this.dialog = page.getByRole("dialog");
    this.account = page.getByRole("button", { name: /^Connected account/ });
    this.connectButton = page.getByRole("button", { name: "Connect wallet" });
  }

  async open(): Promise<void> {
    await this.page.goto("/demo");
  }

  /** Opens the modal with all wallets. */
  async openWallets(): Promise<void> {
    await this.open();
    await this.connectButton.click();
    await this.dialog.getByRole("searchbox").waitFor();
  }

  /** Connects an extension, without signing in. */
  async connect(extension: BrowserExtension): Promise<void> {
    await extension.addTo(this.page.context());
    await this.openWallets();
    await this.dialog.getByRole("button", { name: extension.name }).click();
    await this.dialog.getByRole("button", { name: "Not now" }).click();
    await this.account.waitFor();
  }

  /** Returns the link in the QR code. */
  async readLink(): Promise<string> {
    const link = this.page.locator('a[href^="jabat:"]');
    await link.waitFor({ state: "attached" });
    return (await link.getAttribute("href")) ?? "";
  }

  /** Returns who the server believes the visitor to be. */
  async readSession(): Promise<string | null> {
    return this.page.evaluate(async () => {
      const response = await fetch("/api/session");
      return ((await response.json()) as { address: string | null }).address;
    });
  }

  async sign(message: string): Promise<void> {
    await this.page.getByLabel("Message").fill(message);
    await this.page.getByRole("button", { name: "Sign message" }).click();
  }

  /** Returns the signature, once it is there. */
  async readSignature(): Promise<`0x${string}`> {
    const output = this.page.getByText(/^Signature: 0x/);
    return (await output.innerText()).slice("Signature: ".length) as `0x${string}`;
  }
}
