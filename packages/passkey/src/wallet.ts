import { hkdf } from "@noble/hashes/hkdf.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, randomBytes, utf8ToBytes } from "@noble/hashes/utils.js";
import { PasskeyError } from "./errors.ts";
import { type NewPasskeyOptions, type Vault, type VaultPasskey, withPasskey } from "./vault.ts";
import {
  createPasskey,
  type DerivedKey,
  deriveKey,
  forgetPasskey,
  unsupported,
} from "./webauthn.ts";

export interface PasskeyWallet {
  /** For this browser, to open the wallet again. No other copy of it is needed. */
  readonly vault: Vault;
  /** Overwrite it as soon as you are done. */
  readonly secret: Uint8Array;
}

/** Other passkeys have the id of their vault as the user id, which is shorter. */
const USER_ID_LENGTH = 64;
const KEY_LENGTH = 32;
/** 128 bits, or twelve words. */
const SECRET_LENGTH = 16;

/**
 * Creates a wallet from a new passkey. Every device that has the passkey can bring it back with
 * {@link restoreWallet}, so whoever syncs the user's passkeys also keeps the wallet safe.
 *
 * The user is asked twice: to save the passkey, and to use it. Only the second shows that the passkey
 * gives the wallet back.
 */
export async function createWallet(options: NewPasskeyOptions): Promise<PasskeyWallet> {
  const { appName, userName, rpId = location.hostname } = options;
  const userId = randomBytes(USER_ID_LENGTH);
  const { passkey, output } = await createPasskey({ rpId, appName, userName, userId, exclude: [] });
  try {
    const key = await deriveKey(rpId, [passkey]);
    // It would be another wallet the next time.
    if (output && bytesToHex(output) !== bytesToHex(key.output)) throw unsupported();
    return toWallet(userId, key, { ...passkey, rpId, canRestore: true });
  } catch (error) {
    await forgetPasskey(rpId, passkey.id);
    throw error;
  }
}

/**
 * Lets the user choose a passkey, and brings back the wallet that {@link createWallet} made from it.
 * Works in every browser that has the passkey, also in one that has never seen the wallet.
 *
 * Fails with the code `needs_backup` if the passkey was added to a wallet later. Such a passkey only
 * opens the wallet's vault, so that has to come from somewhere, such as a {@link CloudBackup}.
 */
export async function restoreWallet(rpId: string = location.hostname): Promise<PasskeyWallet> {
  const key = await deriveKey(rpId, []);
  const { id, userId, isSynced, isOnDevice } = key;
  if (userId?.length !== USER_ID_LENGTH) {
    throw new PasskeyError("needs_backup", "This passkey opens a wallet only with its backup");
  }
  const transports = isOnDevice ? ["internal"] : [];
  return toWallet(userId, key, {
    id,
    rpId,
    transports,
    provider: null,
    isSynced,
    canRestore: true,
  });
}

/**
 * Works out the wallet of a passkey. Never change anything here: the same passkey would then give
 * another wallet, and an empty one.
 */
function toWallet(
  userId: Uint8Array,
  key: DerivedKey,
  passkey: Omit<VaultPasskey, "createdAt" | "sealed">,
): PasskeyWallet {
  const { output } = key;
  // The wallet is only as good as this key, so do not accept one that is obviously broken.
  if (output.length !== KEY_LENGTH || output.every((byte) => byte === output[0])) {
    throw unsupported();
  }
  const secret = hkdf(sha256, output, userId, utf8ToBytes("jabat/wallet/1"), SECRET_LENGTH);
  // The same on all devices, so that copies of the vault can be merged.
  const id = bytesToHex(sha256(userId).subarray(0, 16));
  const vault = withPasskey({ version: 1, id, passkeys: [], removed: [] }, secret, key, passkey);
  return { vault, secret };
}
