import { encodeAddress } from "./abi.ts";
import type { Network } from "./network.ts";
import { callContract, RefusedError } from "./rpc.ts";

/** The contract for names that end in `.kisi`. The network has it from the start. */
const NAMES = "0x4b49534900000000000000000000000000000005";
/** `resolve(bytes32)` */
const RESOLVE = "0x5c23bdf5";
/** `nameOf(address)` */
const NAME_OF = "0xf5c57382";

/** Tested before it is put into lower case, because that turns some foreign letters into these. */
const NAME = /^(?=.{3,32}\.)([a-z0-9]+(?:-[a-z0-9]+)*)\.kisi$/i;

export function isKisinodeName(text: string): boolean {
  return /\.kisi$/i.test(text);
}

/** Returns the address that a name leads to right now, or `null`. Rejects without an answer. */
export async function addressOfKisinodeName(
  network: Network,
  name: string,
): Promise<string | null> {
  const [, label] = NAME.exec(name) ?? [];
  if (!label) return null;
  const letters = Array.from(label.toLowerCase(), (letter) => letter.charCodeAt(0).toString(16));
  const word = await askNames(network, RESOLVE + letters.join("").padEnd(64, "0"));
  return word && `0x${word.slice(-40)}`;
}

/** Returns the name that the owner of the address chose for it. It always leads back there. */
export async function kisinodeNameOf(network: Network, address: string): Promise<string | null> {
  const word = await askNames(network, NAME_OF + encodeAddress(address));
  const [, bytes = ""] = /^((?:[0-9a-f]{2})*?)(?:00)*$/i.exec(word ?? "") ?? [];
  const codes = (bytes.match(/../g) ?? []).map((byte) => Number.parseInt(byte, 16));
  const name = `${String.fromCharCode(...codes)}.kisi`;
  return NAME.test(name) ? name : null;
}

/** Returns a word, or `null` for zero, which stands for nothing. */
async function askNames(network: Network, data: string): Promise<string | null> {
  try {
    const answer = await callContract(network, NAMES, data);
    return answer.length === 64 && !/^0*$/.test(answer) ? answer : null;
  } catch (error) {
    if (error instanceof RefusedError) return null;
    throw error;
  }
}
