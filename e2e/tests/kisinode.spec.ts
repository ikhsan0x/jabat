import { Demo } from "../support/demo.ts";
import { ACCOUNT, BrowserExtension } from "../support/extension.ts";
import {
  installKisinode,
  KISINODE_ACCOUNT,
  KISINODE_HASH,
  openKisinode,
} from "../support/kisinode.ts";
import { ETHER } from "../support/money.ts";
import { expect, test } from "../support/test.ts";

/** How the wallet of Kisinode writes `KISINODE_ACCOUNT`, and another address. */
const SHOWN = /kisi[1-9A-HJ-NP-Za-km-z]{33}/;
const FRIEND = "kisi7s5X814zEANY2QViXHLhMQWaF4ZcQnrz9";

let demo: Demo;

test.beforeEach(async ({ page, context, networks }) => {
  demo = new Demo(page);
  networks.kisinode.balances[KISINODE_ACCOUNT] = 20n * ETHER;
  networks.kisinode.gas = 782_700n;
  // Nobody else has used the network yet.
  networks.kisinode.nonce = 0;
  await installKisinode(context);
});

const choose = (): Promise<void> => demo.dialog.getByRole("button", { name: /^Kisinode/ }).click();

async function connect(): Promise<void> {
  await demo.openWallets();
  const { wallet, request } = await openKisinode(demo, choose);
  expect(request).toEqual({ method: "connect", params: {} });
  await expect(demo.dialog.getByText("Continue in the other window")).toBeVisible();
  await expect(wallet.locator("#origin")).toHaveText(new URL(demo.page.url()).origin);
  await wallet.getByRole("button", { name: "Approve" }).click();
  await demo.dialog.getByRole("button", { name: "Not now" }).click();
  await demo.account.waitFor();
}

test("connects the wallet of Kisinode, and sends KISI", { tag: "@everywhere" }, async ({
  page,
  networks,
}) => {
  await connect();
  await expect(demo.account).toHaveAccessibleName(SHOWN);
  await page.reload();
  await expect(demo.account, "it needs no window to come back").toBeVisible();

  await demo.account.click();
  const { dialog } = demo;
  await expect(dialog.getByText("20 KISI")).toBeVisible();
  await dialog.getByRole("button", { name: "Send", exact: true }).click();
  const to = dialog.getByLabel("To");
  await to.fill("sari.eth");
  await dialog.getByLabel("Amount").fill("1.5");
  await dialog.getByRole("button", { name: "Continue" }).click();
  await expect(dialog.getByText("does not exist on Kisinode")).toBeVisible();
  // An address in hex can be from any wallet, and most of them cannot be used here.
  await to.fill(ACCOUNT);
  await dialog.getByRole("button", { name: "Continue" }).click();
  await expect(dialog.getByText("If it is from an Ethereum wallet")).toBeVisible();
  await dialog.getByRole("button", { name: "Back" }).click();
  await to.fill(FRIEND);
  await dialog.getByRole("button", { name: "Continue" }).click();
  await expect(dialog.getByText(FRIEND)).toBeVisible();
  await expect(dialog.locator(".jabat-warning")).toHaveCount(0);

  const send = () => dialog.getByRole("button", { name: "Send", exact: true }).click();
  const { wallet, request } = await openKisinode(demo, send);
  expect(request).toEqual({
    method: "send",
    params: {
      from: KISINODE_ACCOUNT,
      calls: [
        {
          to: "0x4B49534900000000000000000000000000000005",
          value: "0x14d1120d7b160000",
          data: "0x",
        },
      ],
    },
  });
  await wallet.getByRole("button", { name: "Approve" }).click();
  await expect(dialog.getByText("On its way")).toBeVisible();
  await expect(dialog.getByRole("link", { name: "Explorer" })).toHaveAttribute(
    "href",
    `https://kisiscan.kevincode.space/tx/${KISINODE_HASH}`,
  );
  networks.kisinode.receipts[KISINODE_HASH] = "0x1";
  await dialog.getByRole("button", { name: "Done" }).click();
  await expect(dialog.getByText("Confirmed")).toBeVisible();
});

test("signs a message, unless the user says no or closes the window", async ({ page }) => {
  await connect();
  const sign = () => demo.sign("Hello");
  const first = await openKisinode(demo, sign);
  expect(first.request.method).toBe("signMessage");
  await first.wallet.getByRole("button", { name: "Reject" }).click();
  await expect(page.getByText("Not signed: No")).toBeVisible();
  const second = await openKisinode(demo, sign);
  await second.wallet.close();
  await expect(page.getByText("Not signed: The user closed the wallet")).toBeVisible();
  const third = await openKisinode(demo, sign);
  await third.wallet.getByRole("button", { name: "Approve" }).click();
  expect(await demo.readSignature()).toHaveLength("0x".length + 2 * (2420 + 1312));
});

test("does not let an extension use an address that has no owner there", async ({ page }) => {
  await demo.connect(new BrowserExtension());
  await page.getByRole("button", { name: /^Network/ }).click();
  const row = demo.dialog.getByRole("button", { name: /^Kisinode/ });
  await expect(row).toBeDisabled();
  await expect(row).toContainText("Your wallet did not share it");
});

test("disconnects, and leaves nothing behind", async ({ page }) => {
  await connect();
  await demo.account.click();
  await demo.dialog.getByRole("button", { name: "Disconnect" }).click();
  await expect(demo.connectButton).toBeVisible();
  const rest = await page.evaluate(() => Object.keys(localStorage));
  expect(rest.filter((name) => name.startsWith("jabat"))).toEqual([]);
});
