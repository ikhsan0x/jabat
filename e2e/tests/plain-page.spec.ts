import type { Page } from "@playwright/test";
import { ACCOUNT, BrowserExtension } from "../support/extension.ts";
import { makeRich } from "../support/money.ts";
import { expect, test } from "../support/test.ts";

const connectButton = (page: Page) => page.getByRole("button", { name: "Connect wallet" });

test.beforeEach(async ({ page, context, networks }) => {
  makeRich(networks, ACCOUNT, "sari.eth");
  await new BrowserExtension().addTo(context);
  await page.goto("/vanilla/");
});

test("needs one script tag, and no framework", async ({ page }) => {
  const globals = await page.evaluate(() => ({
    hasReact: "React" in window,
    hasJabat: "createJabat" in (window as unknown as { Jabat: object }).Jabat,
  }));
  expect(globals).toEqual({ hasReact: false, hasJabat: true });
});

test("leaves the last word on colors to the page", async ({ page }) => {
  await page.evaluate(() => {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(":root { --jabat-accent: rgb(1, 2, 3); }");
    // Even if it comes first.
    document.adoptedStyleSheets = [sheet, ...document.adoptedStyleSheets];
  });
  await expect(connectButton(page)).toHaveCSS("background-color", "rgb(1, 2, 3)");
});

test("does the same as with React", { tag: "@everywhere" }, async ({ page }) => {
  const dialog = page.getByRole("dialog");
  await connectButton(page).click();
  await expect(dialog.getByRole("button", { name: /MetaMask/ })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(connectButton(page)).toBeFocused();

  await connectButton(page).click();
  await dialog.getByRole("button", { name: "Test Fox" }).click();
  await expect(page.getByText(/^Connected to 0x/)).toBeVisible();
  await page.getByRole("button", { name: "Sign a message" }).click();
  await expect(page.getByText("Signature: signed")).toBeVisible();

  await page.getByRole("button", { name: /^Connected account sari.eth/ }).click();
  await expect(dialog.locator(".jabat-balance-value")).toHaveText("$4,000.00");
  await dialog.getByRole("button", { name: "Change network, now Ethereum" }).click();
  await dialog.getByRole("button", { name: /^OP Mainnet/ }).click();
  await expect(page.getByText(/on eip155:10\.$/), "the page is told").toBeVisible();
  await dialog.getByRole("button", { name: "Close" }).click();

  await page.getByRole("button", { name: "Receive" }).click();
  await expect(dialog.getByRole("img", { name: "QR code of your address" })).toBeVisible();
  await dialog.getByRole("button", { name: "Close" }).click();

  await page.reload();
  await expect(page.getByText(/^Connected to 0x/)).toBeVisible();
  await page.getByRole("button", { name: /^Connected account/ }).click();
  await dialog.getByRole("button", { name: "Disconnect" }).click();
  await expect(connectButton(page)).toBeVisible();
});
