import {
  type Capabilities,
  createCallsId,
  RpcError,
  RpcErrorCode,
  type WalletRequest,
} from "@jabat/core";
import { toRecoveryPhrase } from "@jabat/passkey";
import { createWalletClient, http, publicActions } from "viem";
import { type HDAccount, mnemonicToAccount } from "viem/accounts";
import { sepolia } from "viem/chains";
import { SEPOLIA_RPC_URL } from "../networks.ts";

/** Sepolia, a test network. This demo refuses all others, because nobody has audited it. */
export const TEST_CHAIN = "eip155:11155111";

const UNSUPPORTED_METHOD = 4200;
const ATOMICITY_NOT_SUPPORTED = 5760;

/** It shows all calls of a batch at once, but sends them as one transaction each. */
export const capabilities: Capabilities = {
  [`0x${sepolia.id.toString(16)}`]: { atomic: { status: "unsupported" } },
};

/** Returns the first Ethereum account, the same one that other wallets show for the phrase. */
export function accountOf(secret: Uint8Array): HDAccount {
  return mnemonicToAccount(toRecoveryPhrase(secret));
}

export async function signRequest(account: HDAccount, request: WalletRequest): Promise<unknown> {
  const { method, params } = request;
  const [first, second] = Array.isArray(params) ? params : [];
  if (method === "personal_sign" && isHex(first)) {
    assertOwn(account, second);
    return account.signMessage({ message: { raw: first } });
  }
  if (method === "eth_signTypedData_v4") {
    assertOwn(account, first);
    return account.signTypedData(typeof second === "string" ? JSON.parse(second) : second);
  }
  if (method === "eth_sendTransaction" && isTransaction(first)) {
    assertOwn(account, first.from);
    const [hash] = await sendAll(account, [first]);
    return hash;
  }
  if (method === "wallet_sendCalls" && isBatch(first)) {
    assertOwn(account, first.from);
    if (first.atomicRequired === true) {
      throw new RpcError(ATOMICITY_NOT_SUPPORTED, "This wallet cannot promise all calls or none");
    }
    // Made of the hashes, so that the app can follow the batch when this window is closed.
    return { id: createCallsId(TEST_CHAIN, await sendAll(account, first.calls)) };
  }
  throw new RpcError(UNSUPPORTED_METHOD, `This demo wallet does not support ${method}`);
}

/** Sends one transaction after the other. Stops at the first that does not work. */
async function sendAll(
  account: HDAccount,
  calls: readonly Transaction[],
): Promise<readonly (Hex | null)[]> {
  const client = createWalletClient({
    account,
    chain: sepolia,
    transport: http(SEPOLIA_RPC_URL),
  }).extend(publicActions);
  const hashes: (Hex | null)[] = calls.map(() => null);
  let nonce: number | undefined;
  for (const [index, { to, value, data }] of calls.entries()) {
    const previous = hashes[index - 1];
    const prepare = () =>
      client.prepareTransactionRequest({
        to,
        ...(value && { value: BigInt(value) }),
        ...(data && { data }),
        ...(nonce !== undefined && { nonce }),
      });
    try {
      const transaction = await prepare().catch(async (error: unknown) => {
        // It may build on the one before, which the network does not know yet.
        if (!previous) throw error;
        await client.waitForTransactionReceipt({
          hash: previous,
          checkReplacement: false,
          pollingInterval: 2_000,
        });
        return prepare();
      });
      nonce = transaction.nonce + 1;
      hashes[index] = await client.sendTransaction(transaction);
    } catch (error) {
      // The app gets the reason, such as a lack of test ETH, because the wallet cannot fix it.
      const { shortMessage } = error as { shortMessage?: string };
      if (index === 0) {
        throw new RpcError(RpcErrorCode.Internal, shortMessage ?? "The network refused it");
      }
      break;
    }
  }
  return hashes;
}

function assertOwn({ address }: HDAccount, asked: unknown): void {
  if (typeof asked === "string" && asked.toLowerCase() === address.toLowerCase()) return;
  throw new RpcError(RpcErrorCode.Unauthorized, "This wallet does not have the account");
}

type Hex = `0x${string}`;

interface Transaction {
  readonly to: Hex;
  readonly value?: Hex;
  readonly data?: Hex;
}

function isTransaction(value: unknown): value is Transaction & { readonly from: unknown } {
  if (typeof value !== "object" || value === null) return false;
  const { to, value: amount, data } = value as Record<string, unknown>;
  return isHex(to) && [amount, data].every((item) => item === undefined || isHexNumber(item));
}

function isBatch(value: unknown): value is {
  readonly from: unknown;
  readonly atomicRequired: unknown;
  readonly calls: readonly Transaction[];
} {
  if (typeof value !== "object" || value === null) return false;
  const { chainId, calls } = value as Record<string, unknown>;
  return (
    Number(chainId) === sepolia.id &&
    Array.isArray(calls) &&
    calls.length > 0 &&
    calls.every(isTransaction)
  );
}

function isHex(value: unknown): value is Hex {
  return typeof value === "string" && /^0x(?:[0-9a-f]{2})*$/i.test(value);
}

function isHexNumber(value: unknown): value is Hex {
  return typeof value === "string" && /^0x[0-9a-f]*$/i.test(value);
}
