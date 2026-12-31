import { sha3_256 } from "@noble/hashes/sha3.js";
import { bytesToHex, concatBytes, hexToBytes, utf8ToBytes } from "@noble/hashes/utils.js";

/**
 * CAIP-2 id of Kisinode, a network for contracts of Ethereum whose accounts have post-quantum keys.
 *
 * An address there comes from an ML-DSA key. The one of an Ethereum wallet looks the same, but nobody
 * can ever use it on Kisinode, so what is sent to it is lost.
 */
export const KISINODE_CHAIN_ID = "eip155:5474";

const PREFIX = "kisi";
const DIGITS = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
/** As many as the largest address needs. Smaller ones start with zeros, which are written as `1`. */
const DIGIT_COUNT = 33;
const CHECKSUM_LENGTH = 4;

/** Hashes for one purpose, which the tag names. */
function taggedHash(tag: string, bytes: Uint8Array): Uint8Array {
  return sha3_256(concatBytes(sha3_256(utf8ToBytes(tag)), bytes));
}

/** Returns the address of the account whose first key this is, in lower case. */
export function addressOfKey(publicKey: Uint8Array): string {
  // The number of the kind of key, which is ML-DSA-44.
  const encoded = concatBytes(Uint8Array.of(1), publicKey);
  return `0x${bytesToHex(taggedHash("KISI-v1/address", encoded).subarray(0, 20))}`;
}

function checksumOf(address: string): string {
  const hash = taggedHash("KISI-v1/address-text", hexToBytes(address.slice(2)));
  return bytesToHex(hash.subarray(0, CHECKSUM_LENGTH));
}

/**
 * Writes an address the way Kisinode shows it: `kisi` and 33 characters, with a checksum. Nobody can
 * take it for the address of another network.
 *
 * Returns everything that is not an address in hex as it is.
 */
export function formatKisinodeAddress(address: string): string {
  if (!/^0x[0-9a-f]{40}$/i.test(address)) return address;
  let rest = BigInt(address + checksumOf(address));
  let text = "";
  for (let index = 0; index < DIGIT_COUNT; index++) {
    text = DIGITS.charAt(Number(rest % 58n)) + text;
    rest /= 58n;
  }
  return PREFIX + text;
}

/** Reverses {@link formatKisinodeAddress}. Returns `null` if there is a mistake in the text. */
export function parseKisinodeAddress(text: string): string | null {
  const digits = text.slice(PREFIX.length);
  if (!text.startsWith(PREFIX) || digits.length !== DIGIT_COUNT) return null;
  let value = 0n;
  for (const digit of digits) {
    const index = DIGITS.indexOf(digit);
    if (index < 0) return null;
    value = value * 58n + BigInt(index);
  }
  const hex = value.toString(16).padStart(2 * (20 + CHECKSUM_LENGTH), "0");
  const address = `0x${hex.slice(0, 40)}`;
  return hex.length === 48 && hex.slice(40) === checksumOf(address) ? address : null;
}
