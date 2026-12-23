import { privateKeyToAccount } from "viem/accounts";
import { Demo } from "../support/demo.ts";
import { BrowserExtension } from "../support/extension.ts";
import { addressOf, connectWithFingerprint } from "../support/fingerprint.ts";
import { expect, test } from "../support/test.ts";

/** Keys that everyone knows, for signatures that the server accepts. */
const accounts = [`0x${"11".repeat(32)}`, `0x${"22".repeat(32)}`].map((key) =>
  privateKeyToAccount(key as `0x${string}`),
);
const addresses = accounts.map(({ address }) => address);

let demo: Demo;
let extension: BrowserExtension;

test.beforeEach(({ page }) => {
  demo = new Demo(page);
  extension = new BrowserExtension("Test Fox", addresses);
  extension.answer = (method, params) => {
    if (method !== "personal_sign") return null;
    const [raw, address] = params as [`0x${string}`, string];
    return accounts
      .find((account) => account.address === address)
      ?.signMessage({ message: { raw } });
  };
});

const connectExtension = async (): Promise<void> => {
  await extension.addTo(demo.page.context());
  await demo.openWallets();
  await demo.dialog.getByRole("button", { name: extension.name }).click();
};

const signIn = (): Promise<void> =>
  demo.dialog.getByRole("button", { name: "Sign in", exact: true }).click();

test("connects and signs in with one touch", async ({ page }) => {
  const wallet = await connectWithFingerprint(demo);
  const address = await addressOf(wallet);
  expect(await demo.readSession()).toBe(address);
  expect(await page.evaluate(() => document.cookie), "scripts cannot read the cookie").toBe("");

  await page.reload();
  await expect(page.getByText("You are signed in.")).toBeVisible();
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page.getByText("not signed in")).toBeVisible();
  await expect.poll(() => demo.readSession()).toBeNull();

  await demo.account.click();
  await demo.dialog.getByRole("button", { name: /^Sign in/ }).click();
  await signIn();
  await expect(wallet.getByRole("heading", { name: /^Sign in to jabat.localhost/ })).toBeVisible();
  await wallet.getByRole("button", { name: "Approve" }).click();
  await expect(demo.dialog.getByText("Signed in", { exact: true })).toBeVisible();
  expect(await demo.readSession()).toBe(address);

  await demo.dialog.getByRole("button", { name: "Disconnect" }).click();
  await expect(demo.connectButton).toBeVisible();
  await expect.poll(() => demo.readSession(), "disconnecting signs out").toBeNull();
});

test("asks again after the user declined", async ({ page }) => {
  const answer = extension.answer;
  extension.answer = () => {
    throw { code: 4001, message: "User rejected" };
  };
  await connectExtension();
  await signIn();
  await expect(demo.dialog.getByText("declined in your wallet")).toBeVisible();
  expect(await demo.readSession()).toBeNull();

  extension.answer = answer;
  await demo.dialog.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByText("You are signed in.")).toBeVisible();
  expect(await demo.readSession()).toBe(addresses[0]);
  expect(extension.count("personal_sign")).toBe(2);

  await page.reload();
  await expect(page.getByText("You are signed in.")).toBeVisible();
  expect(extension.count("personal_sign"), "a reload asks for nothing").toBe(2);
});

test("does not take one account for another", async ({ page }) => {
  await connectExtension();
  await signIn();
  await expect(page.getByText("You are signed in.")).toBeVisible();
  extension.share([...addresses].reverse());
  await expect(page.getByText("not signed in")).toBeVisible();
  await expect.poll(() => demo.readSession()).toBeNull();
});

test("is the same in all tabs", async ({ page, context }) => {
  await connectExtension();
  await signIn();
  await expect(page.getByText("You are signed in.")).toBeVisible();
  const other = new Demo(await context.newPage());
  await other.open();
  await expect(other.page.getByText("You are signed in.")).toBeVisible();
  await other.page.getByRole("button", { name: "Sign out" }).click();
  await expect(other.page.getByText("not signed in")).toBeVisible();
  await expect.poll(() => other.readSession()).toBeNull();

  // The first tab finds out when the user comes back to it.
  await page.bringToFront();
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await expect(page.getByText("not signed in")).toBeVisible();
});

test("can wait, and does not nag", { tag: "@everywhere" }, async ({ page }) => {
  await connectExtension();
  await demo.dialog.getByRole("button", { name: "Not now" }).click();
  await expect(page.getByRole("button", { name: "Sign message" })).toBeVisible();
  await page.reload();
  await expect(page.getByText("not signed in")).toBeVisible();
  await expect(demo.dialog).toHaveCount(0);
});
