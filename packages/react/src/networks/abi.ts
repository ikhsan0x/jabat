/**
 * The few parts of the contract ABI that Jabat needs. A library for all of it would be many times
 * larger. Everything here is hex without `0x`, and one word is 64 digits.
 */

const WORD = 64;

export interface ContractCall {
  readonly to: string;
  /** With `0x`. */
  readonly data: string;
}

/** Encodes a number that is not negative. */
export function encodeNumber(value: bigint | number): string {
  return value.toString(16).padStart(WORD, "0");
}

export function encodeAddress(address: string): string {
  return address.slice(2).toLowerCase().padStart(WORD, "0");
}

/** Encodes the length of the bytes, and then the bytes. */
export function encodeBytes(hex: string): string {
  return encodeNumber(hex.length / 2) + hex.padEnd(Math.ceil(hex.length / WORD) * WORD, "0");
}

/** Splits an answer into numbers. */
export function readNumbers(answer: string): readonly bigint[] {
  return (answer.match(/.{64}/g) ?? []).map((word) => BigInt(`0x${word}`));
}

/** Reads the bytes that the word at this position points to, from where the pointers count. */
export function readBytes(answer: string, position = 0, origin = 0): string {
  const start = origin + readPointer(answer, position);
  const length = readPointer(answer, start);
  const end = start + WORD + length;
  if (end > answer.length) throw new Error("The answer is too short");
  return answer.slice(start + WORD, end);
}

/** Reads a number of bytes, as a number of digits. */
function readPointer(answer: string, position: number): number {
  const word = answer.slice(position, position + WORD);
  // Anything larger than the longest answer is nonsense, and would lose digits.
  if (!/^0{56}[0-9a-f]{8}$/i.test(word)) throw new Error("The answer makes no sense");
  return Number.parseInt(word, 16) * 2;
}

export function toText(hex: string): string {
  const bytes = (hex.match(/../g) ?? []).map((byte) => Number.parseInt(byte, 16));
  return new TextDecoder().decode(new Uint8Array(bytes));
}

/** `aggregate3((address,bool,bytes)[])` of Multicall3. */
const AGGREGATE = "0x82ad56cb";

/** Puts many calls into one, of which any may fail. */
export function encodeAggregate(calls: readonly ContractCall[]): string {
  const entries = calls.map(
    ({ to, data }) =>
      encodeAddress(to) + encodeNumber(1) + encodeNumber(3 * 32) + encodeBytes(data.slice(2)),
  );
  let offset = entries.length * 32;
  const offsets = entries.map((entry) => {
    const own = offset;
    offset += entry.length / 2;
    return encodeNumber(own);
  });
  return (
    AGGREGATE + encodeNumber(32) + encodeNumber(calls.length) + [...offsets, ...entries].join("")
  );
}

/** Returns what each call answered, or `null` for those that failed. */
export function decodeAggregate(answer: string, count: number): readonly (string | null)[] {
  const list = readPointer(answer, 0) + WORD;
  if (Number(readNumbers(answer.slice(list - WORD, list))[0]) !== count) {
    throw new Error("The network did not answer every call");
  }
  return Array.from({ length: count }, (_, index) => {
    const entry = list + readPointer(answer, list + index * WORD);
    const isSuccess = /1$/.test(answer.slice(entry, entry + WORD));
    return isSuccess ? readBytes(answer, entry + WORD, entry) : null;
  });
}
