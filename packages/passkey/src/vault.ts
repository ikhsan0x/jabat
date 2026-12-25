import { xchacha20poly1305 } from "@noble/ciphers/chacha.js";
import { hkdf } from "@noble/hashes/hkdf.js";
import { sha256 } from "@noble/hashes/sha2.js";
import {
  bytesToHex,
  concatBytes,
  hexToBytes,
  randomBytes,
  utf8ToBytes,
} from "@noble/hashes/utils.js";
import { base64urlnopad } from "@scure/base";
import { PasskeyError } from "./errors.ts";
import {
  type CreatedPasskey,
  createPasskey,
  type DerivedKey,
  deriveKey,
  forgetPasskey,
} from "./webauthn.ts";

/** A passkey, together with the wallet's secret that only it can decrypt. */
export interface VaultPasskey extends CreatedPasskey {
  /** The domain it belongs to. Browsers offer it nowhere else, except on related domains. */
  readonly rpId: string;
  /** In milliseconds since 1970. */
  readonly createdAt: number;
  /** `hex(nonce || ciphertext)` of the wallet's secret. */
  readonly sealed: string;
  /**
   * Whether this passkey alone brings the wallet back, without a copy of the vault. That is so for
   * the one that `createWallet` made. It is a backup only if it {@link CreatedPasskey.isSynced}.
   */
  readonly canRestore: boolean;
}

/**
 * The encrypted secret of a wallet, once for each passkey.
 *
 * Plain JSON, and useless without a passkey, so it can be stored anywhere. Unless one of the passkeys
 * {@link VaultPasskey.canRestore}, losing every copy of it is what a user cannot recover from, except
 * with the recovery phrase.
 */
export interface Vault {
  readonly version: 1;
  /** Random, and the same in all copies of the vault. */
  readonly id: string;
  readonly passkeys: readonly VaultPasskey[];
  /** Ids of passkeys that were removed, so that an older copy does not bring them back. */
  readonly removed: readonly string[];
}

export interface NewPasskeyOptions {
  /** The name of the wallet, for the browser's window. */
  readonly appName: string;
  /** What password managers show for this passkey, such as a shortened address, or the date. */
  readonly userName: string;
  /**
   * The domain that the passkey belongs to. Defaults to the domain of the page. A domain higher up,
   * such as `example.com` on `wallet.example.com`, makes it work on all of its subdomains.
   */
  readonly rpId?: string;
}

const NONCE_LENGTH = 24;
const HEX = /^(?:[0-9a-f]{2})+$/;

/**
 * Creates a passkey and encrypts the wallet's secret with it. Use this for a wallet that exists
 * already, and `createWallet` for a new one, which needs no copy of the vault anywhere.
 *
 * The user is asked twice: to save the passkey, and to use it. Only the second shows that the
 * passkey can open the vault again, so nothing depends on it before that.
 */
export function createVault(secret: Uint8Array, options: NewPasskeyOptions): Promise<Vault> {
  const id = bytesToHex(randomBytes(16));
  return addPasskey({ version: 1, id, passkeys: [], removed: [] }, secret, options);
}

/** Returns the vault with another passkey, such as one of another device or domain. */
export async function addPasskey(
  vault: Vault,
  secret: Uint8Array,
  options: NewPasskeyOptions,
): Promise<Vault> {
  const { appName, userName, rpId = location.hostname } = options;
  const exclude = vault.passkeys.filter((passkey) => passkey.rpId === rpId);
  const userId = hexToBytes(vault.id);
  const { passkey } = await createPasskey({ rpId, appName, userName, userId, exclude });
  try {
    const key = await deriveKey(rpId, [passkey]);
    return withPasskey(vault, secret, key, { ...passkey, rpId, canRestore: false });
  } catch (error) {
    await forgetPasskey(rpId, passkey.id);
    throw error;
  }
}

/** Encrypts the secret with a key that a passkey derived, and puts both into the vault. */
export function withPasskey(
  vault: Vault,
  secret: Uint8Array,
  key: DerivedKey,
  passkey: Omit<VaultPasskey, "createdAt" | "sealed">,
): Vault {
  const nonce = randomBytes(NONCE_LENGTH);
  const cipher = xchacha20poly1305(sealingKey(vault, key.output), nonce);
  const sealed = bytesToHex(concatBytes(nonce, cipher.encrypt(secret)));
  // Password managers may sync a passkey only after it was saved.
  const isSynced = passkey.isSynced || key.isSynced;
  const added: VaultPasskey = { ...passkey, isSynced, createdAt: Date.now(), sealed };
  return { ...vault, passkeys: [...vault.passkeys, added] };
}

/** Returns the vault without a passkey. This does not undo what the passkey has opened before. */
export function removePasskey(vault: Vault, passkeyId: string): Vault {
  const passkeys = vault.passkeys.filter(({ id }) => id !== passkeyId);
  if (passkeys.length === 0) throw new Error("A vault needs at least one passkey");
  return { ...vault, passkeys, removed: [...vault.removed, passkeyId] };
}

/** Returns whether the vault has a passkey of the domain, which defaults to that of the page. */
export function hasPasskeyFor(vault: Vault, rpId: string = location.hostname): boolean {
  return vault.passkeys.some((passkey) => passkey.rpId === rpId);
}

/**
 * Asks the user for a passkey, and returns the wallet's secret.
 *
 * Uses a passkey of this domain if there is one, or else of the domain that the wallet had before.
 * That one has to list this domain as related. Overwrite the secret as soon as you are done.
 */
export async function openVault(vault: Vault): Promise<Uint8Array> {
  const rpId = hasPasskeyFor(vault) ? location.hostname : vault.passkeys[0]?.rpId;
  const candidates = vault.passkeys.filter((passkey) => passkey.rpId === rpId);
  if (!rpId) throw invalidVault();
  const { id, output } = await deriveKey(rpId, candidates);
  const passkey = candidates.find((candidate) => candidate.id === id);
  if (!passkey) throw invalidVault();
  const sealed = hexToBytes(passkey.sealed);
  try {
    const nonce = sealed.subarray(0, NONCE_LENGTH);
    const cipher = xchacha20poly1305(sealingKey(vault, output), nonce);
    return cipher.decrypt(sealed.subarray(NONCE_LENGTH));
  } catch (cause) {
    throw new PasskeyError("invalid_vault", "The passkey does not open this wallet", { cause });
  }
}

/** Combines two copies of a vault that were changed on different devices. */
export function mergeVaults(first: Vault, second: Vault): Vault {
  if (first.id !== second.id) throw new Error("These are different wallets");
  const removed = new Set([...first.removed, ...second.removed]);
  const passkeys = new Map<string, VaultPasskey>();
  for (const passkey of [...first.passkeys, ...second.passkeys]) {
    if (removed.has(passkey.id)) continue;
    const known = passkeys.get(passkey.id);
    passkeys.set(passkey.id, known ? mergePasskeys(known, passkey) : passkey);
  }
  // Two devices can each remove what the other kept. A wallet must stay possible to open.
  if (passkeys.size === 0) return first;
  return { ...first, passkeys: [...passkeys.values()], removed: [...removed] };
}

/** A device that restored the wallet knows less about the passkey than the one that made it. */
function mergePasskeys(first: VaultPasskey, second: VaultPasskey): VaultPasskey {
  return {
    ...second,
    transports: second.transports.length > 0 ? second.transports : first.transports,
    provider: second.provider ?? first.provider,
    isSynced: first.isSynced || second.isSynced,
    createdAt: Math.min(first.createdAt, second.createdAt),
    canRestore: first.canRestore || second.canRestore,
  };
}

/** Reads a vault that was stored with `JSON.stringify`. */
export function parseVault(text: string): Vault {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw invalidVault();
  }
  if (!isRecord(value) || value.version !== 1 || !isHex(value.id, 16)) throw invalidVault();
  const { id, passkeys, removed } = value;
  if (!Array.isArray(passkeys) || passkeys.length === 0) throw invalidVault();
  if (!Array.isArray(removed) || !removed.every(isText)) throw invalidVault();
  return { version: 1, id, passkeys: passkeys.map(parsePasskey), removed };
}

function parsePasskey(value: unknown): VaultPasskey {
  if (!isRecord(value)) throw invalidVault();
  // Vaults from version 0.1 do not have the last one.
  const { id, rpId, transports, provider, isSynced, createdAt, sealed, canRestore = false } = value;
  if (
    !isText(id) ||
    !/^[\w-]+$/.test(id) ||
    !isText(rpId) ||
    !Array.isArray(transports) ||
    !transports.every(isText) ||
    !(provider === null || isText(provider)) ||
    typeof isSynced !== "boolean" ||
    typeof createdAt !== "number" ||
    !isHex(sealed) ||
    typeof canRestore !== "boolean"
  ) {
    throw invalidVault();
  }
  return { id, rpId, transports, provider, isSynced, createdAt, sealed, canRestore };
}

/**
 * Returns the address that hands the vault over to the wallet's new domain.
 *
 * The part after the # does not reach the server. The new domain reads it with
 * {@link takeMovedVault}, opens the vault with the old passkey and adds one of its own.
 */
export function moveUrl(vault: Vault, destination: string): string {
  const url = new URL(destination);
  url.hash = MOVE_PREFIX + base64urlnopad.encode(utf8ToBytes(JSON.stringify(vault)));
  return url.href;
}

const MOVE_PREFIX = "vault=";

/**
 * Returns the vault that {@link moveUrl} put into the address of the page, and clears it there.
 *
 * Anyone can make such a link. Never let the vault replace one that has another id.
 */
export function takeMovedVault(): Vault | null {
  const hash = location.hash.slice(1);
  if (!hash.startsWith(MOVE_PREFIX)) return null;
  history.replaceState(null, "", location.pathname + location.search);
  try {
    const bytes = base64urlnopad.decode(hash.slice(MOVE_PREFIX.length));
    return parseVault(new TextDecoder().decode(bytes));
  } catch {
    return null;
  }
}

/** Returns the key for one passkey of one vault. Nothing else is ever encrypted with it. */
function sealingKey(vault: Vault, output: Uint8Array): Uint8Array {
  return hkdf(sha256, output, hexToBytes(vault.id), utf8ToBytes("jabat/vault/1"), 32);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isText(value: unknown): value is string {
  return typeof value === "string" && value.length <= 2048;
}

function isHex(value: unknown, bytes?: number): value is string {
  return isText(value) && HEX.test(value) && (bytes === undefined || value.length === bytes * 2);
}

function invalidVault(): PasskeyError {
  return new PasskeyError("invalid_vault", "This is not a backup of a wallet");
}
