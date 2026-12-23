import type { Page } from "@playwright/test";
import { Demo } from "../support/demo.ts";
import { phone } from "../support/screen.ts";
import { expect, test } from "../support/test.ts";

let demo: Demo;

test.beforeEach(({ page }) => {
  demo = new Demo(page);
});

const approve = (wallet: Page): Promise<void> =>
  wallet.getByRole("button", { name: "Connect", exact: true }).click();

/** Opens the wallet of the demo in a tab of its own, and gives it the link from the app. */
const openLink = async (): Promise<Page> => {
  await demo.openWallets();
  const link = await demo.readLink();
  const wallet = await demo.page.context().newPage();
  await wallet.goto("/wallet");
  await wallet.getByLabel("Pairing link").fill(link);
  return wallet;
};

const connect = async (): Promise<Page> => {
  const wallet = await openLink();
  await wallet.getByRole("button", { name: "Open link" }).click();
  await approve(wallet);
  await expect(demo.account).toBeVisible();
  return wallet;
};

const sign = async (app: Demo, wallet: Page): Promise<void> => {
  await app.page.getByRole("button", { name: "Sign message" }).click();
  await wallet.getByRole("button", { name: "Approve" }).click();
  await expect(app.page.getByText(/^Signature: 0x[0-9a-f]{130}/)).toBeVisible();
};

test("stays connected through reloads on both sides", async ({ page }) => {
  const wallet = await connect();
  await page.reload();
  await sign(demo, wallet);
  await wallet.reload();
  await expect(wallet.getByText("Connected to Jabat demo")).toBeVisible();
  await page.reload();
  await sign(demo, wallet);
  await wallet.reload();
  await expect(wallet.getByText("Connected to Jabat demo")).toBeVisible();
  await expect(
    wallet.getByRole("heading", { name: "personal_sign" }),
    "a request that was answered does not come back",
  ).toHaveCount(0);
});

test("shares the connection between tabs", async ({ page, context }) => {
  const wallet = await connect();
  const other = new Demo(await context.newPage());
  await other.open();
  await expect(other.account).toBeVisible();

  await page.getByRole("button", { name: "Sign message" }).click();
  await wallet.getByRole("button", { name: "Decline" }).click();
  await expect(page.getByText("Not signed: The user declined")).toBeVisible();
  await expect(other.page.getByText("Not signed"), "only one tab asked").toHaveCount(0);
  await sign(other, wallet);

  await other.account.click();
  await other.dialog.getByRole("button", { name: "Disconnect" }).click();
  await expect(demo.connectButton).toBeVisible();
  await expect(wallet.getByText("Disconnected from the app.")).toBeVisible();
  await wallet.reload();
  await expect(wallet.getByLabel("Pairing link"), "the wallet forgot the app").toBeVisible();
});

test("finds out that the wallet disconnected while the app was closed", async ({
  page,
  context,
}) => {
  const wallet = await connect();
  await page.goto("about:blank");
  await wallet.getByRole("button", { name: "Disconnect" }).click();
  await expect(wallet.getByLabel("Pairing link")).toBeVisible();
  const again = new Demo(await context.newPage());
  await again.open();
  await expect(again.connectButton).toBeVisible();
});

test.describe("on the same phone", () => {
  test.use(phone);

  test("opens the wallet with a link", async ({ context }) => {
    await demo.openWallets();
    await demo.dialog.getByRole("button", { name: /Phone wallet/ }).tap();
    const [wallet] = await Promise.all([
      context.waitForEvent("page"),
      demo.dialog.getByRole("link", { name: "Open in wallet" }).tap(),
    ]);
    await expect(wallet.getByText("Connect to Jabat demo?")).toBeVisible();
    expect(wallet.url(), "the secret is gone from the address").not.toContain("jabat:");
    await approve(wallet);
    await expect(wallet.getByText("Go back to the app")).toBeVisible();
    await expect(demo.account).toBeVisible();
  });

  test("works although only one of both is ever awake", async ({ page, context }) => {
    /** What phones do to an app in the background. */
    const createSleeper = async (target: Page): Promise<(isAwake: boolean) => Promise<void>> => {
      const session = await context.newCDPSession(target);
      return async (isAwake) => {
        const state = isAwake ? "active" : "frozen";
        await session.send("Page.setWebLifecycleState", { state });
      };
    };
    const wallet = await openLink();
    const wakeApp = await createSleeper(page);
    const wakeWallet = await createSleeper(wallet);

    await wakeApp(false);
    await wallet.getByRole("button", { name: "Open link" }).tap();
    await approve(wallet);
    await expect(wallet.getByText("Go back to the app")).toBeVisible();
    await wakeWallet(false);
    await wakeApp(true);
    await expect(demo.account).toBeVisible();

    await page.getByRole("button", { name: "Sign message" }).tap();
    await expect(page.getByText("Waiting for the wallet")).toBeVisible();
    await page.waitForTimeout(300);
    await wakeApp(false);
    await wakeWallet(true);
    await wallet.getByRole("button", { name: "Approve" }).tap();
    await wallet.waitForTimeout(300);
    await wakeWallet(false);
    await wakeApp(true);
    await expect(page.getByText(/^Signature: 0x/)).toBeVisible();
    await wakeWallet(true);
  });
});
