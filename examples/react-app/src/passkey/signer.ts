import { RpcError, RpcErrorCode, type WalletRequest } from "@jabat/core";
import { toRecoveryPhrase } from "@jabat/passkey";
import { createWalletClient, http } from "viem";
import { type HDAccount, mnemonicToAccount } from "viem/accounts";
import { sepolia } from "viem/chains";
import { SEPOLIA_RPC_URL } from "../networks.ts";

/** Sepolia, a test network. This demo refuses all others, because nobody has audited it. */
export const TEST_CHAIN = "eip155:11155111";

const UNSUPPORTED_METHOD = 4200;

/** Returns the first Ethereum account, the same one that other wallets show for the phrase. */
export function accountOf(secret: Uint8Array): HDAccount {
  return mnemonicToAccount(toRecoveryPhrase(secret));
}

export async function signRequest(account: HDAccount, request: WalletRequest): Promise<string> {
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
    const { to, value, data } = first;
    const wallet = createWalletClient({
      account,
      chain: sepolia,
      transport: http(SEPOLIA_RPC_URL),
    });
    try {
      return await wallet.sendTransaction({
        to,
        ...(value && { value: BigInt(value) }),
        ...(data && { data }),
      });
    } catch (error) {
      // The app gets the reason, such as a lack of test ETH, because the wallet cannot fix it.
      const { shortMessage } = error as { shortMessage?: string };
      throw new RpcError(RpcErrorCode.Internal, shortMessage ?? "The network refused it");
    }
  }
  throw new RpcError(UNSUPPORTED_METHOD, `This demo wallet does not support ${method}`);
}

function assertOwn({ address }: HDAccount, asked: unknown): void {
  if (typeof asked === "string" && asked.toLowerCase() === address.toLowerCase()) return;
  throw new RpcError(RpcErrorCode.Unauthorized, "This wallet does not have the account");
}

type Hex = `0x${string}`;

function isTransaction(value: unknown): value is {
  readonly from: unknown;
  readonly to: Hex;
  readonly value?: Hex;
  readonly data?: Hex;
} {
  if (typeof value !== "object" || value === null) return false;
  const { to, value: amount, data } = value as Record<string, unknown>;
  return (
    isHex(to) && [amount, data].every((item) => item === undefined || typeof item === "string")
  );
}

function isHex(value: unknown): value is Hex {
  return typeof value === "string" && /^0x(?:[0-9a-f]{2})*$/i.test(value);
}
