import { type AppSession, createPairing } from "@jabat/core";
import type { Page } from "@playwright/test";
import { encodeFunctionData, erc20Abi, type Hex } from "viem";
import { PUBLIC_RELAY_URL, RELAY_URL } from "../ports.ts";
import { approveConnection, createWallet, FingerprintReader } from "../support/fingerprint.ts";
import { SEPOLIA_USDC as USDC } from "../support/money.ts";
import { expect, test } from "../support/test.ts";

const SEPOLIA = "eip155:11155111";
const FRIEND = "0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed";

const transfer = encodeFunctionData({
  abi: erc20Abi,
  functionName: "transfer",
  args: [FRIEND, 5_000_000n],
});
const approve = (amount: bigint): Hex =>
  encodeFunctionData({ abi: erc20Abi, functionName: "approve", args: [FRIEND, amount] });

/** Connects the fingerprint wallet to an app that runs in the test, and not in a browser. */
async function connect(wallet: Page): Promise<AppSession> {
  const pairing = await createPairing({
    relayUrl: RELAY_URL,
    metadata: { name: "Test app", url: "https://app.example" },
    chains: [SEPOLIA],
  });
  // The page may only talk to the public relay, which is the local one here.
  const uri = pairing.uri.replace(
    encodeURIComponent(RELAY_URL),
    encodeURIComponent(PUBLIC_RELAY_URL),
  );
  await FingerprintReader.addTo(wallet);
  await wallet.goto(`/passkey#${uri}`);
  await createWallet(wallet);
  await approveConnection(wallet);
  return pairing.approval;
}

const requests: readonly {
  readonly name: string;
  readonly transaction: { readonly to: string; readonly value?: string; readonly data?: Hex };
  readonly title: string;
  readonly texts: readonly string[];
}[] = [
  {
    name: "a transfer of a token",
    transaction: { to: USDC, data: transfer },
    title: "Send 5 USDC?",
    texts: [FRIEND, USDC],
  },
  {
    name: "a transfer of ether",
    transaction: { to: FRIEND, value: "0x2386f26fc10000" },
    title: "Send 0.01 ETH?",
    texts: [FRIEND],
  },
  {
    name: "access to some of a token",
    transaction: { to: USDC, data: approve(2_500_000n) },
    title: "Let someone take your USDC?",
    texts: ["2.5 USDC", FRIEND],
  },
  {
    name: "access to all of a token",
    transaction: { to: USDC, data: approve(2n ** 256n - 1n) },
    title: "Let someone take your USDC?",
    texts: ["all of it, at any time", "They could take all your USDC"],
  },
  {
    name: "the end of that access",
    transaction: { to: USDC, data: approve(0n) },
    title: "Take back access to USDC?",
    texts: ["0 USDC"],
  },
  {
    name: "a contract that nobody knows",
    transaction: { to: USDC, data: "0xdeadbeef" },
    title: "Use a contract?",
    texts: ["cannot tell what it does", "0xdeadbeef"],
  },
  {
    name: "a transfer of a token that nobody knows",
    transaction: { to: FRIEND, data: transfer },
    title: "Use a contract?",
    texts: ["cannot tell what it does"],
  },
];

test("explains what a transaction does before anyone approves it", async ({
  page: wallet,
  networks,
}) => {
  networks.sepolia.tokens[USDC.toLowerCase()] = { decimals: 6, symbol: "USDC", balances: {} };
  await wallet.goto("/passkey");
  const session = await connect(wallet);
  const from = session.accounts[0]?.split(":")[2];
  for (const { name, transaction, title, texts } of requests) {
    await test.step(name, async () => {
      const answer = session
        .request({
          chainId: SEPOLIA,
          method: "eth_sendTransaction",
          params: [{ from, value: "0x0", ...transaction }],
        })
        .then(
          () => "sent",
          (error: { code: number }) => error.code,
        );
      await expect(wallet.getByRole("heading", { name: title })).toBeVisible();
      for (const text of texts) await expect(wallet.locator("section")).toContainText(text);
      await wallet.getByRole("button", { name: "Decline" }).click();
      expect(await answer).toBe(4001);
    });
  }
  await session.disconnect();
});
