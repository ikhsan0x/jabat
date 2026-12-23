import { Demo } from "../support/demo.ts";
import { ACCOUNT, BrowserExtension, OTHER_ACCOUNT } from "../support/extension.ts";
import { connectWithFingerprint } from "../support/fingerprint.ts";
import { makeRich } from "../support/money.ts";
import { isOnScreen } from "../support/screen.ts";
import { expect, test } from "../support/test.ts";

const HASH = `0x${"ab".repeat(32)}`;

let demo: Demo;
let extension: BrowserExtension;

test.beforeEach(({ page, networks }) => {
  demo = new Demo(page);
  extension = new BrowserExtension();
  makeRich(networks, ACCOUNT, "sari.eth");
});

test("shows who is connected, and what they have", { tag: "@everywhere" }, async ({ page }) => {
  await demo.connect(extension);
  await demo.account.click();
  await expect(demo.dialog.locator(".jabat-account-name")).toHaveText("sari.eth");
  await expect(demo.dialog.getByText("2 ETH", { exact: true })).toBeVisible();
  await expect(demo.dialog.locator(".jabat-balance-value")).toHaveText("$4,000.00");
  await expect(demo.dialog.getByRole("button", { name: /^Tokens/ })).toContainText("$1,520.00");
  await page.waitForTimeout(400);
  expect(await isOnScreen(demo.dialog)).toBe(true);
  const small = demo.dialog
    .locator("button, a")
    .evaluateAll((all) =>
      all.filter((one) => one.getBoundingClientRect().height < 44).map((one) => one.textContent),
    );
  expect(await small, "everything is large enough for a finger").toEqual([]);

  await demo.dialog.getByRole("button", { name: "Receive" }).click();
  await expect(demo.dialog.getByRole("img", { name: "QR code of your address" })).toBeVisible();
});

test("changes the account and the network", { tag: "@everywhere" }, async () => {
  await demo.connect(extension);
  await demo.account.click();
  const { dialog } = demo;
  await dialog.getByRole("button", { name: "Change account, now 1 of 2" }).click();
  await dialog.getByRole("button", { name: /^Account 2/ }).click();
  await expect(dialog.getByRole("button", { name: "Change account, now 2 of 2" })).toBeVisible();
  await expect(demo.account).toHaveAccessibleName(new RegExp(OTHER_ACCOUNT, "i"));

  extension.refuses = true;
  await dialog.getByRole("button", { name: "Change network, now Ethereum" }).click();
  await dialog.getByRole("button", { name: /^OP Mainnet/ }).click();
  await expect(dialog.getByRole("alert")).toBeVisible();
  extension.refuses = false;
  await dialog.getByRole("button", { name: /^Sepolia/ }).click();
  await expect(dialog.getByRole("button", { name: "Change network, now Sepolia" })).toBeVisible();
  expect(extension.chainId).toBe(11155111);
});

test("follows a transaction until it is confirmed", { tag: "@everywhere" }, async ({
  page,
  networks,
}) => {
  extension.chainId = 11155111;
  extension.answer = () => HASH;
  await demo.connect(extension);
  await page.getByRole("button", { name: "Send a test transaction" }).click();
  await expect(page.getByText(/^Sent\. Open/)).toBeVisible();
  await demo.account.click();
  const activity = demo.dialog.getByRole("button", { name: /^Activity/ });
  await expect(activity).toContainText("Sent 0 ETH");
  await expect(activity).not.toContainText("Confirmed");
  networks.sepolia.receipts[HASH] = "0x1";
  await expect(activity).toContainText("Confirmed");
  await activity.click();
  await expect(demo.dialog.getByRole("link", { name: /Sent 0 ETH/ })).toHaveAttribute(
    "href",
    `https://sepolia.etherscan.io/tx/${HASH}`,
  );
});

test("leaves nothing behind", { tag: "@everywhere" }, async ({ page }) => {
  await demo.connect(extension);
  await demo.account.click();
  await demo.dialog.getByRole("button", { name: "Disconnect" }).click();
  await expect(demo.connectButton).toBeVisible();
  expect(await page.evaluate(() => ({ ...localStorage }))).toEqual({});
});

test("leads to the settings of the wallet", { tag: "@everywhere" }, async ({ page }) => {
  const wallet = await connectWithFingerprint(demo);
  await demo.account.click();
  await page.waitForTimeout(400);
  const { height } = (await demo.dialog.boundingBox()) ?? { height: 0 };
  expect(height, "the window stays compact").toBeLessThan(420);
  for (const name of [/^Change network/, "Settings", "Close"]) {
    const box = await demo.dialog.getByRole("button", { name }).boundingBox();
    expect(Math.min(box?.width ?? 0, box?.height ?? 0)).toBeGreaterThanOrEqual(44);
  }
  await demo.dialog.getByRole("button", { name: "Settings" }).click();
  await demo.dialog.getByRole("button", { name: /^Recovery phrase/ }).click();
  await expect(wallet.getByRole("heading", { name: "Recovery phrase" })).toBeVisible();
});
