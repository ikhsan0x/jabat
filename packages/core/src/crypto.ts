import { xchacha20poly1305 } from "@noble/ciphers/chacha.js";
import { x25519 } from "@noble/curves/ed25519.js";
import { hkdf } from "@noble/hashes/hkdf.js";
import { sha256 } from "@noble/hashes/sha2.js";
import {
  bytesToHex,
  concatBytes,
  hexToBytes,
  randomBytes,
  utf8ToBytes,
} from "@noble/hashes/utils.js";

export type Role = "app" | "wallet";

export interface KeyPair {
  readonly publicKey: Uint8Array;
  readonly secretKey: Uint8Array;
}

/** Separate keys per direction, so a message can never be reflected to its sender. */
export interface ChannelKeys {
  readonly send: Uint8Array;
  readonly receive: Uint8Array;
}

const NONCE_LENGTH = 24;

export function generateKeyPair(): KeyPair {
  return x25519.keygen();
}

export function randomTopic(): string {
  return bytesToHex(randomBytes(32));
}

/**
 * Derives the two directional keys from an X25519 exchange.
 *
 * Both public keys and the topic are bound into the derivation. Throws when the
 * peer's public key is malformed or of low order.
 */
export function deriveChannelKeys(
  role: Role,
  own: KeyPair,
  peerPublicKey: Uint8Array,
  topic: string,
): ChannelKeys {
  const shared = x25519.getSharedSecret(own.secretKey, peerPublicKey);
  const [appKey, walletKey] =
    role === "app" ? [own.publicKey, peerPublicKey] : [peerPublicKey, own.publicKey];
  const info = concatBytes(utf8ToBytes("jabat/1 channel"), appKey, walletKey);
  const output = hkdf(sha256, shared, hexToBytes(topic), info, 64);
  const appToWallet = output.slice(0, 32);
  const walletToApp = output.slice(32);
  return role === "app"
    ? { send: appToWallet, receive: walletToApp }
    : { send: walletToApp, receive: appToWallet };
}

/** Encrypts with XChaCha20-Poly1305 and returns `hex(nonce || ciphertext)`. */
export function seal(key: Uint8Array, plaintext: string, aad: string): string {
  const nonce = randomBytes(NONCE_LENGTH);
  const cipher = xchacha20poly1305(key, nonce, utf8ToBytes(aad));
  return bytesToHex(concatBytes(nonce, cipher.encrypt(utf8ToBytes(plaintext))));
}

/** Reverses {@link seal}. Throws when the box is malformed or was tampered with. */
export function open(key: Uint8Array, box: string, aad: string): string {
  const bytes = hexToBytes(box);
  const cipher = xchacha20poly1305(key, bytes.subarray(0, NONCE_LENGTH), utf8ToBytes(aad));
  return new TextDecoder().decode(cipher.decrypt(bytes.subarray(NONCE_LENGTH)));
}
