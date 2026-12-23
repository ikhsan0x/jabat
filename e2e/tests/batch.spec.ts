import { parseTransaction, recoverTransactionAddress, type TransactionSerialized } from "viem";
import { Demo } from "../support/demo.ts";
import { ACCOUNT, BrowserExtension } from "../support/extension.ts";
import { addressOf, connectWithFingerprint } from "../support/fingerprint.ts";
import { makeRich } from "../support/money.ts";
import { expect, test } from "../support/test.ts";

let demo: Demo;

test.beforeEach(({ page, networks }) => {
  demo = new Demo(page);
  networks.sepolia.confirmAfterMs = 1_000;
});

const sendTwo = (): Promise<void> =>
  demo.page.getByRole("button", { name: "Send two at once" }).click();

/** Connects an extension that is on the test network. */
const connectExtension = async (extension: BrowserExtension): Promise<void> => {
  extension.chainId = 11155111;
  await demo.connect(extension);
};

test("sends two transactions with one fingerprint", async ({ page, networks }) => {
  const { sepolia } = networks;
  const wallet = await connectWithFingerprint(demo);
  sepolia.balances[(await addressOf(wallet)).toLowerCase()] = 10n ** 18n;
  let estimates = 0;
  sepolia.onEstimate = () => {
    estimates++;
    const [first] = sepolia.transactions;
    // Like a swap that only works once the approval before it is there.
    if (first && !sepolia.receipts[first.hash]) throw new Error("execution reverted");
  };

  await sendTwo();
  await expect(wallet.getByRole("heading", { name: "Do these 2 things?" })).toBeVisible();
  await expect(wallet.getByRole("heading", { name: "2. Send 0 ETH" })).toBeVisible();
  await wallet.getByRole("button", { name: "Approve" }).click();
  await expect(wallet.getByText("Keep this window open")).toBeVisible();
  await expect(wallet.getByRole("button", { name: "Decline" })).toBeDisabled();
  await expect(page.getByText(/^Sent\. Open/)).toBeVisible();

  const transactions = sepolia.transactions.map(({ raw }) => raw as TransactionSerialized);
  expect(transactions.map((raw) => parseTransaction(raw).nonce)).toEqual([5, 6]);
  expect(estimates, "the second one waited for the first").toBeGreaterThan(2);
  const signers = transactions.map((serializedTransaction) =>
    recoverTransactionAddress({ serializedTransaction }),
  );
  expect(new Set(await Promise.all(signers))).toEqual(new Set([await addressOf(wallet)]));

  await demo.account.click();
  const activity = demo.dialog.getByRole("button", { name: /^Activity/ });
  await expect(activity).toContainText("Sent 0 ETH and 1 more");
  await expect(activity).toContainText("Confirmed");
});

test("says so when only the first one went through", { tag: "@everywhere" }, async ({
  page,
  networks,
}) => {
  const { sepolia } = networks;
  const wallet = await connectWithFingerprint(demo);
  sepolia.balances[(await addressOf(wallet)).toLowerCase()] = 10n ** 18n;
  sepolia.confirmAfterMs = 200;
  sepolia.onEstimate = () => {
    if (sepolia.transactions.length > 0) throw new Error("execution reverted");
  };
  await sendTwo();
  await wallet.getByRole("button", { name: "Approve" }).click();
  await expect(page.getByText(/^Sent\. Open/)).toBeVisible();
  await demo.account.click();
  await expect(demo.dialog.getByText("Partly failed")).toBeVisible();
  expect(sepolia.transactions).toHaveLength(1);
});

test("sends nothing if the user declines", async ({ page, networks }) => {
  const wallet = await connectWithFingerprint(demo);
  await sendTwo();
  await wallet.getByRole("button", { name: "Decline" }).click();
  await expect(page.getByText("Not sent: The user declined")).toBeVisible();
  expect(networks.sepolia.transactions).toEqual([]);
});

test("asks an extension that can do it only once", async ({ page, networks }) => {
  makeRich(networks, ACCOUNT, "sari.eth");
  const hash = `0x${"cd".repeat(32)}`;
  const extension = new BrowserExtension();
  extension.capabilities = { "0xaa36a7": { atomic: { status: "supported" } } };
  let status: object = { status: 100 };
  extension.answer = (method) => (method === "wallet_getCallsStatus" ? status : { id: "0x1234" });
  await connectExtension(extension);
  await sendTwo();
  await expect(page.getByText(/^Sent\. Open/)).toBeVisible();
  expect(extension.count("wallet_sendCalls")).toBe(1);
  expect(extension.count("eth_sendTransaction")).toBe(0);
  const request = extension.calls.find(({ method }) => method === "wallet_sendCalls");
  expect(request?.params).toMatchObject([{ calls: [{}, {}] }]);

  await demo.account.click();
  status = { status: 200, receipts: [{ transactionHash: hash }] };
  await expect(demo.dialog.getByText("Confirmed")).toBeVisible();
  await demo.dialog.getByRole("button", { name: /^Activity/ }).click();
  await expect(demo.dialog.getByRole("link", { name: /Sent 0 ETH and 1 more/ })).toHaveAttribute(
    "href",
    new RegExp(hash),
  );
});

test("asks other extensions for one after the other", { tag: "@everywhere" }, async ({
  page,
  networks,
}) => {
  makeRich(networks, ACCOUNT, "sari.eth");
  const hash = `0x${"ab".repeat(32)}`;
  networks.sepolia.receipts[hash] = "0x1";
  const extension = new BrowserExtension();
  extension.answer = () => hash;
  await connectExtension(extension);
  await sendTwo();
  await expect(page.getByText(/^Sent\. Open/)).toBeVisible();
  expect(extension.count("eth_sendTransaction")).toBe(2);
});
