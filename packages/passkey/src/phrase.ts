import { entropyToMnemonic, generateMnemonic, mnemonicToEntropy } from "@scure/bip39";
import { wordlist } from "@scure/bip39/wordlists/english.js";
import { PasskeyError } from "./errors.ts";

/** Returns the secret of a new wallet: 128 random bits, or twelve words. */
export function newSecret(): Uint8Array {
  return mnemonicToEntropy(generateMnemonic(wordlist, 128), wordlist);
}

/** Returns the secret as a BIP-39 recovery phrase, which other wallets understand too. */
export function toRecoveryPhrase(secret: Uint8Array): string {
  return entropyToMnemonic(secret, wordlist);
}

/** Reverses {@link toRecoveryPhrase}. Ignores capitals and extra spaces. */
export function fromRecoveryPhrase(phrase: string): Uint8Array {
  const words = phrase.normalize("NFKD").toLowerCase().trim().split(/\s+/).join(" ");
  try {
    return mnemonicToEntropy(words, wordlist);
  } catch {
    // The original error can contain a part of the phrase.
    throw new PasskeyError("invalid_phrase", "This is not a valid recovery phrase");
  }
}
