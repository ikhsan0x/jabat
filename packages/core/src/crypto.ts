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

/**
 * Where one side reads and writes, and with which keys.
 *
 * Each direction has its own topic and key, so a message can never be reflected to its sender.
 */
export interface LinkKeys {
  readonly inbox: string;
  readonly outbox: string;
  readonly receive: Uint8Array;
  readonly send: Uint8Array;
}

export const SECRET_LENGTH = 32;
const NONCE_LENGTH = 24;

export function generateKeyPair(): KeyPair {
  return x25519.keygen();
}

export function randomSecret(): Uint8Array {
  return randomBytes(SECRET_LENGTH);
}

/** Returns 16 random bytes as hex, enough to never repeat. */
export function randomId(): string {
  return bytesToHex(randomBytes(16));
}

/** Derives the topics and keys of a pairing from the secret in its URI. */
export function derivePairingKeys(role: Role, secret: Uint8Array): LinkKeys {
  return deriveLinkKeys(role, secret, "jabat/1 pairing");
}

/** Derives the topics and keys of a session from its secret. */
export function deriveSessionKeys(role: Role, secret: Uint8Array): LinkKeys {
  return deriveLinkKeys(role, secret, "jabat/1 link");
}

function deriveLinkKeys(role: Role, secret: Uint8Array, info: string): LinkKeys {
  const output = hkdf(sha256, secret, undefined, utf8ToBytes(info), 128);
  const appInbox = bytesToHex(output.subarray(0, 32));
  const walletInbox = bytesToHex(output.subarray(32, 64));
  const toWallet = output.slice(64, 96);
  const toApp = output.slice(96, 128);
  return role === "app"
    ? { inbox: appInbox, outbox: walletInbox, receive: toApp, send: toWallet }
    : { inbox: walletInbox, outbox: appInbox, receive: toWallet, send: toApp };
}

/**
 * Derives the secret of a session from an X25519 exchange.
 *
 * The secret of the pairing and both public keys are bound into it. Knowing the pairing URI is not
 * enough to compute it. Throws when the peer's public key is malformed or of low order.
 */
export function deriveSessionSecret(
  role: Role,
  own: KeyPair,
  peerPublicKey: Uint8Array,
  pairingSecret: Uint8Array,
): Uint8Array {
  const shared = x25519.getSharedSecret(own.secretKey, peerPublicKey);
  const [appKey, walletKey] =
    role === "app" ? [own.publicKey, peerPublicKey] : [peerPublicKey, own.publicKey];
  const info = concatBytes(utf8ToBytes("jabat/1 session"), appKey, walletKey);
  return hkdf(sha256, shared, pairingSecret, info, SECRET_LENGTH);
}

/** Encrypts with XChaCha20-Poly1305 and returns `hex(nonce || ciphertext)`. */
export function seal(key: Uint8Array, plaintext: string, topic: string): string {
  const nonce = randomBytes(NONCE_LENGTH);
  const cipher = xchacha20poly1305(key, nonce, associatedData(topic));
  return bytesToHex(concatBytes(nonce, cipher.encrypt(utf8ToBytes(plaintext))));
}

/** Reverses {@link seal}. Throws when the box is malformed or was tampered with. */
export function open(key: Uint8Array, box: string, topic: string): string {
  const bytes = hexToBytes(box);
  const cipher = xchacha20poly1305(key, bytes.subarray(0, NONCE_LENGTH), associatedData(topic));
  return new TextDecoder().decode(cipher.decrypt(bytes.subarray(NONCE_LENGTH)));
}

function associatedData(topic: string): Uint8Array {
  return utf8ToBytes(`jabat/1|${topic}`);
}
