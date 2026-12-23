import { Demo } from "../support/demo.ts";
import { ACCOUNT, BrowserExtension } from "../support/extension.ts";
import { isOnScreen, phone, scan } from "../support/screen.ts";
import { expect, test } from "../support/test.ts";

let demo: Demo;

test.beforeEach(({ page }) => {
  demo = new Demo(page);
});

test.describe("with a sharp screen", () => {
  test.use({ deviceScaleFactor: 2 });

  test("shows a code that phones can read", async ({ page }) => {
    await demo.openWallets();
    const link = await demo.readLink();
    await expect.poll(() => scan(page.locator(".jabat-qr")).catch(() => "")).toBe(link);
  });
});

test("lists installed wallets, and suggests others", async ({ context }) => {
  await new BrowserExtension("Test Fox").addTo(context);
  await demo.openWallets();
  await expect(demo.dialog.getByText("Installed")).toBeVisible();
  await expect(demo.dialog.getByRole("button", { name: "Test Fox" })).toHaveCount(1);
  expect(await demo.dialog.locator(".jabat-row").count()).toBeGreaterThan(30);
  const icons = demo.dialog.locator(".jabat-row img");
  await expect
    .poll(() =>
      icons.evaluateAll((all) =>
        all.filter((icon) => !("naturalWidth" in icon && icon.naturalWidth)),
      ),
    )
    .toHaveLength(0);
});

test("waits for the approval of an extension, and connects", async ({ context, page }) => {
  const extension = new BrowserExtension();
  let approve = () => {};
  extension.onConnect = () => new Promise<void>((resolve) => (approve = resolve));
  await extension.addTo(context);
  await demo.openWallets();
  await demo.dialog.getByRole("button", { name: "Test Fox" }).click();
  await expect(demo.dialog.getByText("Approve in Test Fox")).toBeVisible();
  approve();
  await demo.dialog.getByRole("button", { name: "Not now" }).click();
  await expect(demo.account).toHaveAccessibleName(new RegExp(ACCOUNT));
  await expect(demo.dialog).toHaveCount(0);

  await demo.sign("Hello");
  await expect(page.getByText("Signature: signed")).toBeVisible();
  expect(extension.count("personal_sign")).toBe(1);
});

test("says why an extension did not connect, and tries again", async ({ context }) => {
  const extension = new BrowserExtension();
  extension.onConnect = () => {
    throw { code: 4001, message: "User rejected" };
  };
  await extension.addTo(context);
  await demo.openWallets();
  await demo.dialog.getByRole("button", { name: "Test Fox" }).click();
  await expect(demo.dialog.getByText("Test Fox declined the connection.")).toBeVisible();

  extension.onConnect = () => {
    throw { code: -32002, message: "Already pending" };
  };
  await demo.dialog.getByRole("button", { name: "Try again" }).click();
  await expect(demo.dialog.getByText(/Check whether it is unlocked/)).toBeVisible();

  extension.onConnect = () => {};
  await demo.dialog.getByRole("button", { name: "Try again" }).click();
  await demo.dialog.getByRole("button", { name: "Not now" }).click();
  await expect(demo.account).toBeVisible();
});

test("remembers an extension, without asking it again", async ({ page }) => {
  const extension = new BrowserExtension();
  await demo.connect(extension);
  await page.reload();
  await expect(demo.account).toBeVisible();
  expect(extension.count("eth_requestAccounts")).toBe(1);
});

test("helps to install a wallet", async () => {
  await demo.openWallets();
  await expect(demo.dialog.getByText("Installed")).toHaveCount(0);
  await demo.dialog.getByRole("button", { name: /OKX/ }).click();
  await expect(demo.dialog.getByRole("link", { name: "Install extension" })).toHaveAttribute(
    "href",
    "https://chromewebstore.google.com/detail/mcohilncbfahbmgdjkbpemcciiolgcge",
  );
});

test("finds a wallet by its name", async () => {
  await demo.openWallets();
  const search = demo.dialog.getByRole("searchbox");
  await search.fill("rabb");
  await expect(demo.dialog.getByRole("button", { name: /Rabby/ })).toBeVisible();
  await expect(demo.dialog.getByRole("button", { name: /MetaMask/ })).toHaveCount(0);
  await search.fill("no such wallet");
  await expect(demo.dialog.getByText(/No wallet called/)).toBeVisible();
});

test("works with the keyboard", async ({ page }) => {
  await demo.open();
  await demo.connectButton.focus();
  await page.keyboard.press("Enter");
  await expect(demo.dialog).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(demo.dialog).toHaveCount(0);
  await expect(demo.connectButton).toBeFocused();
});

test.describe("in a short window", () => {
  test.use({ viewport: { width: 700, height: 420 } });

  test("fits, and everything can be reached", async ({ page }) => {
    await demo.openWallets();
    await page.waitForTimeout(400);
    expect(await isOnScreen(demo.dialog)).toBe(true);
    const copy = demo.dialog.getByRole("button", { name: "Copy link" });
    await copy.scrollIntoViewIfNeeded();
    await expect(copy).toBeInViewport();
  });
});

test.describe("on a phone", () => {
  test.use(phone);

  test("goes from the list to a wallet, and back", async ({ page }) => {
    await demo.openWallets();
    const detail = page.locator(".jabat-detail");
    await expect(detail).toBeHidden();
    await demo.dialog.getByRole("button", { name: /Phone wallet/ }).tap();
    await expect(demo.dialog.getByRole("link", { name: "Open in wallet" })).toBeVisible();
    await expect(detail).toBeFocused();
    await demo.dialog.getByRole("button", { name: "Back" }).tap();
    await demo.dialog.getByRole("button", { name: /Trust Wallet/ }).tap();
    await expect(demo.dialog.getByRole("link", { name: "Get the app" })).toBeVisible();
  });
});
