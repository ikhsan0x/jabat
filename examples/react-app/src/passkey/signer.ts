import { RpcError, RpcErrorCode, type WalletRequest } from "@jabat/core";
import { toRecoveryPhrase } from "@jabat/passkey";
import { type HDAccount, mnemonicToAccount } from "viem/accounts";

/** Sepolia, a test network. This demo refuses all others, because nobody has audited it. */
export const TEST_CHAIN = "eip155:11155111";

const UNSUPPORTED_METHOD = 4200;

/** Returns the first Ethereum account, the same one that other wallets show for the phrase. */
export function accountOf(secret: Uint8Array): HDAccount {
  return mnemonicToAccount(toRecoveryPhrase(secret));
}

export function signRequest(account: HDAccount, request: WalletRequest): Promise<string> {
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
  throw new RpcError(UNSUPPORTED_METHOD, `This demo wallet does not support ${method}`);
}

function assertOwn({ address }: HDAccount, asked: unknown): void {
  if (typeof asked === "string" && asked.toLowerCase() === address.toLowerCase()) return;
  throw new RpcError(RpcErrorCode.Unauthorized, "This wallet does not have the account");
}

function isHex(value: unknown): value is `0x${string}` {
  return typeof value === "string" && /^0x(?:[0-9a-f]{2})*$/i.test(value);
}
