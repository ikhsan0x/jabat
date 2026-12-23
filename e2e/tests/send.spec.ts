import { decodeFunctionData, erc20Abi } from "viem";
import { Demo } from "../support/demo.ts";
import { ACCOUNT, BrowserExtension } from "../support/extension.ts";
import { ETHER, makeRich, USDC } from "../support/money.ts";
import { expect, test } from "../support/test.ts";

const FRIEND = "0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed";

let demo: Demo;
let extension: BrowserExtension;

test.beforeEach(({ page, networks }) => {
  demo = new Demo(page);
  extension = new BrowserExtension();
  extension.answer = () => `0x${"ab".repeat(32)}`;
  makeRich(networks, ACCOUNT, "sari.eth");
});

/** Returns the transactions that the wallet was asked for. */
const readTransactions = (): { to: string; value: string; data?: `0x${string}` }[] =>
  extension.calls
    .filter(({ method }) => method === "eth_sendTransaction")
    .map(({ params }) => (params as [{ to: string; value: string }])[0]);

test("sends a token to someone", { tag: "@everywhere" }, async () => {
  await demo.connect(extension);
  await demo.account.click();
  const { dialog } = demo;
  await dialog.getByRole("button", { name: /^Tokens/ }).click();
  const names = dialog.locator(".jabat-row .jabat-name");
  await expect(names.first(), "the most valuable first").toContainText("USDC");
  await expect(names.nth(1)).toContainText("DAI");
  await dialog.getByRole("button", { name: /^USDC/ }).click();

  const to = dialog.getByLabel("To");
  const amount = dialog.getByLabel("Amount");
  const proceed = dialog.getByRole("button", { name: "Continue" });
  // One letter is wrong, which the checksum tells.
  await to.fill(FRIEND.replace("BeAed", "BeAec"));
  await amount.fill("2,5");
  await proceed.click();
  await expect(dialog.getByText("There is a mistake in this address")).toBeVisible();
  await to.fill(USDC);
  await proceed.click();
  await expect(dialog.getByText("This is the address of a token")).toBeVisible();
  await to.fill(FRIEND);
  await amount.fill("1501");
  await proceed.click();
  await expect(dialog.getByText("You have only 1,500 USDC.")).toBeVisible();
  await to.fill("sari.eth");
  await amount.fill("2,5");
  await proceed.click();
  await expect(dialog.getByText("This is your own address.")).toBeVisible();
  await expect(dialog.getByText(ACCOUNT)).toBeVisible();
  expect(readTransactions(), "nothing was sent so far").toEqual([]);

  await dialog.getByRole("button", { name: "Back" }).click();
  await to.fill(FRIEND);
  await proceed.click();
  await expect(dialog.getByText(FRIEND)).toBeVisible();
  await dialog.getByRole("button", { name: "Send", exact: true }).click();
  await expect(dialog.getByText("On its way")).toBeVisible();
  const [transaction] = readTransactions();
  expect(transaction?.to.toLowerCase()).toBe(USDC.toLowerCase());
  expect(transaction?.value).toBe("0x0");
  expect(decodeFunctionData({ abi: erc20Abi, data: transaction?.data ?? "0x" })).toEqual({
    functionName: "transfer",
    args: [FRIEND, 2_500_000n],
  });

  await dialog.getByRole("button", { name: "Done" }).click();
  await expect(dialog.getByText("Sent 2.5 USDC")).toBeVisible();
});

test("sends everything, and leaves enough for the fee", { tag: "@everywhere" }, async ({
  networks,
}) => {
  // Optimism takes a second fee, for the space on Ethereum.
  networks.optimism.l1Fee = 5_000_000_000_000n;
  await demo.connect(extension);
  await demo.account.click();
  const { dialog } = demo;
  await dialog.getByRole("button", { name: /^Change network/ }).click();
  await dialog.getByRole("button", { name: /^OP Mainnet/ }).click();
  await expect(
    dialog.getByRole("button", { name: "Change network, now OP Mainnet" }),
  ).toBeVisible();
  await dialog.getByRole("button", { name: "Send", exact: true }).click();
  await dialog.getByLabel("To").fill(FRIEND);
  await dialog.getByRole("button", { name: "Max" }).click();
  await dialog.getByRole("button", { name: "Continue" }).click();
  await expect(dialog.getByText("You send")).toBeVisible();
  await dialog.getByRole("button", { name: "Send", exact: true }).click();
  await expect(dialog.getByText("On its way")).toBeVisible();
  const left = ETHER - BigInt(readTransactions()[0]?.value ?? 0);
  const { gas, gasPrice, l1Fee } = networks.optimism;
  const fee = gas * gasPrice + (l1Fee ?? 0n);
  // Wallets made with viem set aside 2.4 times the fee, and refuse to send if that is not there.
  expect(left).toBeGreaterThan((fee * 24n) / 10n);
  expect(left).toBeLessThan(5n * fee);
});

test("sends nothing if the user declines", async () => {
  extension.answer = () => {
    throw { code: 4001, message: "User rejected" };
  };
  await demo.connect(extension);
  await demo.account.click();
  const { dialog } = demo;
  await dialog.getByRole("button", { name: "Send", exact: true }).click();
  await dialog.getByLabel("To").fill(FRIEND);
  await dialog.getByLabel("Amount").fill("0.5");
  await dialog.getByRole("button", { name: "Continue" }).click();
  await dialog.getByRole("button", { name: "Send", exact: true }).click();
  await expect(dialog.getByText("Nothing was sent")).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Try again" })).toBeVisible();
});
