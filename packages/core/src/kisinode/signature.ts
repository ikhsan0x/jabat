import { bytesToHex, hexToBytes } from "@noble/hashes/utils.js";
import { askNode } from "../node-rpc.ts";
import { addressOfKey } from "./address.ts";

/** Checks an ML-DSA signature with a key. A function of the network, like `ecrecover` on Ethereum. */
const VERIFY_WITH_KEY = "0x0000000000000000000000000000000000004b01";
/** Does the same with the current key of an account. */
const VERIFY_FOR_ACCOUNT = "0x0000000000000000000000000000000000004b02";
const SIGNATURE_LENGTH = 2_420;
const PUBLIC_KEY_LENGTH = 1_312;
const YES = `0x${"1".padStart(64, "0")}`;

/**
 * Asks Kisinode whether an account has signed a hash. Only the network knows which key an account
 * has, because it can change.
 *
 * Returns `false` as well if the network does not answer.
 */
export async function isSignedOnKisinode(
  address: string,
  hash: Uint8Array,
  signature: string,
  rpcUrl: string,
): Promise<boolean> {
  try {
    const bytes = hexToBytes(signature.replace(/^0x/, ""));
    const says = async (to: string, data: string): Promise<boolean> =>
      (await askNode(rpcUrl, "eth_call", [{ to, data: `0x${data}` }, "latest"])) === YES;
    if (bytes.length === SIGNATURE_LENGTH) {
      const account = address.slice(2).toLowerCase().padStart(64, "0");
      return await says(VERIFY_FOR_ACCOUNT, account + bytesToHex(hash) + bytesToHex(bytes));
    }
    // The network does not know the key of an account that has never sent anything, so the wallet
    // adds it. It counts only if the address was made from it, and is still the current one.
    if (bytes.length !== SIGNATURE_LENGTH + PUBLIC_KEY_LENGTH) return false;
    if (addressOfKey(bytes.subarray(SIGNATURE_LENGTH)) !== address.toLowerCase()) return false;
    const [count, isValid] = await Promise.all([
      askNode(rpcUrl, "eth_getTransactionCount", [address, "latest"]),
      says(VERIFY_WITH_KEY, bytesToHex(hash) + bytesToHex(bytes)),
    ]);
    return typeof count === "string" && BigInt(count) === 0n && isValid;
  } catch {
    return false;
  }
}
