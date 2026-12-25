import { randomBytes, utf8ToBytes } from "@noble/hashes/utils.js";
import { base64urlnopad } from "@scure/base";
import { PasskeyError } from "./errors.ts";

/** What a passkey derives its key from. Another value would lock everyone out. */
const PRF_INPUT = utf8ToBytes("jabat/passkey/1");
const TIMEOUT_MS = 5 * 60_000;

/** Flags of the authenticator data, whose layout is fixed by the WebAuthn standard. */
const FLAG_USER_VERIFIED = 0x04;
const FLAG_BACKED_UP = 0x10;
const FLAGS_OFFSET = 32;
const AAGUID_OFFSET = 37;

const PROVIDERS: ReadonlyMap<string, string> = new Map([
  ["ea9b8d664d011d213ce4b6b48cb575d4", "Google Password Manager"],
  ["fbfc3007154e4ecc8c0b6e020557d7bd", "Apple Passwords"],
  ["dd4ec289e01d41c9bb8970fa845d4bf2", "Apple Passwords"],
  ["d345266801fd4c12926c83a4204853aa", "Microsoft Password Manager"],
  ["08987058cadc4b81b6e130de50dcbe96", "Windows Hello"],
  ["9ddd1817af5a4672a2b93e3dd95000a9", "Windows Hello"],
  ["6028b017b1d44c02b4b3afcdafc96bb2", "Windows Hello"],
  ["bada5566a7aa401fbd9645619a55120d", "1Password"],
  ["d548826e79b4db40a3d811116f7e8349", "Bitwarden"],
  ["53414d53554e47000000000000000000", "Samsung Pass"],
]);

/** What identifies a passkey, without anything secret. */
export interface PasskeyDescriptor {
  /** The credential id, as base64url. */
  readonly id: string;
  /** How to reach it, such as `internal`. Lets browsers show the right window. */
  readonly transports: readonly string[];
}

export interface CreatedPasskey extends PasskeyDescriptor {
  /** Where the passkey is stored, if that is known. */
  readonly provider: string | null;
  /** Whether the provider keeps a copy, so that other devices of the user have it too. */
  readonly isSynced: boolean;
}

export interface CreatePasskeyOptions {
  readonly rpId: string;
  readonly appName: string;
  /** What password managers show, to tell several wallets apart. */
  readonly userName: string;
  /** A new passkey replaces an old one with the same id, unless that is excluded. */
  readonly userId: Uint8Array;
  readonly exclude: readonly PasskeyDescriptor[];
}

/** Returns whether it is worth trying. Only using a passkey shows whether it can derive keys. */
export async function isPasskeySupported(): Promise<boolean> {
  if (typeof PublicKeyCredential === "undefined") return false;
  try {
    const capabilities = await PublicKeyCredential.getClientCapabilities();
    return (capabilities as Record<string, boolean>)["extension:prf"] !== false;
  } catch {
    return true;
  }
}

export interface NewPasskey {
  readonly passkey: CreatedPasskey;
  /** What it derives. Many password managers tell only once the passkey is used. */
  readonly output: Uint8Array | null;
}

/** Asks the user to save a new passkey. */
export async function createPasskey(options: CreatePasskeyOptions): Promise<NewPasskey> {
  const { rpId, appName, userName, userId, exclude } = options;
  const credential = await ask((signal) =>
    navigator.credentials.create({
      signal,
      publicKey: {
        rp: { id: rpId, name: appName },
        user: { id: copy(userId), name: userName, displayName: userName },
        // Nobody checks a signature: what counts is the key, which only the passkey can derive.
        challenge: copy(randomBytes(32)),
        pubKeyCredParams: [
          { type: "public-key", alg: -7 },
          { type: "public-key", alg: -257 },
        ],
        authenticatorSelection: { residentKey: "required", userVerification: "required" },
        excludeCredentials: exclude.map(toCredentialDescriptor),
        extensions: { prf: { eval: { first: copy(PRF_INPUT) } } },
        timeout: TIMEOUT_MS,
      },
    }),
  );
  const { prf } = credential.getClientExtensionResults();
  if (prf?.enabled === false) {
    await forgetPasskey(rpId, credential.id);
    throw unsupported();
  }
  const response = credential.response as AuthenticatorAttestationResponse;
  const data = new Uint8Array(response.getAuthenticatorData());
  const aaguid = Array.from(data.subarray(AAGUID_OFFSET, AAGUID_OFFSET + 16), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
  const passkey = {
    id: credential.id,
    transports: response.getTransports(),
    provider: PROVIDERS.get(aaguid) ?? null,
    isSynced: hasFlag(data, FLAG_BACKED_UP),
  };
  return { passkey, output: prf?.results ? copyOf(prf.results.first) : null };
}

export interface DerivedKey {
  /** The passkey that the user chose. */
  readonly id: string;
  /** 32 bytes that are the same every time, and that nothing else can compute. */
  readonly output: Uint8Array;
  /** The user id that the passkey was made with. Always there if the user could choose any passkey. */
  readonly userId: Uint8Array | null;
  /** Whether other devices of the user have the passkey by now. */
  readonly isSynced: boolean;
  /** Whether it is on this device, and not on a security key or a phone. */
  readonly isOnDevice: boolean;
}

/**
 * Asks the user for one of the passkeys, and lets it derive its key. Without a list, the user chooses
 * from all of their passkeys for the domain.
 */
export async function deriveKey(
  rpId: string,
  passkeys: readonly PasskeyDescriptor[],
): Promise<DerivedKey> {
  const credential = await ask((signal) =>
    navigator.credentials.get({
      signal,
      publicKey: {
        rpId,
        challenge: copy(randomBytes(32)),
        allowCredentials: passkeys.map(toCredentialDescriptor),
        userVerification: "required",
        extensions: { prf: { eval: { first: copy(PRF_INPUT) } } },
        timeout: TIMEOUT_MS,
      },
    }),
  );
  const output = credential.getClientExtensionResults().prf?.results?.first;
  const { authenticatorData, userHandle } = credential.response as AuthenticatorAssertionResponse;
  const data = new Uint8Array(authenticatorData);
  // Some authenticators have another key for when nobody was checked. That would be another wallet.
  if (!output || !hasFlag(data, FLAG_USER_VERIFIED)) throw unsupported();
  return {
    id: credential.id,
    output: copyOf(output),
    userId: userHandle && userHandle.byteLength > 0 ? copyOf(userHandle) : null,
    isSynced: hasFlag(data, FLAG_BACKED_UP),
    isOnDevice: credential.authenticatorAttachment === "platform",
  };
}

/** Tells the password manager to drop a passkey that opens nothing. Best effort. */
export async function forgetPasskey(rpId: string, credentialId: string): Promise<void> {
  try {
    await PublicKeyCredential.signalUnknownCredential({ rpId, credentialId });
  } catch {
    // Not every browser can. The user is left with a passkey that does nothing.
  }
}

/** Browsers allow one question at a time. A new one replaces the one that is open. */
let current: AbortController | null = null;

async function ask(
  question: (signal: AbortSignal) => Promise<Credential | null>,
): Promise<PublicKeyCredential> {
  current?.abort();
  const controller = new AbortController();
  current = controller;
  try {
    const credential = await question(controller.signal);
    if (!credential) throw new PasskeyError("cancelled", "No passkey was chosen");
    return credential as PublicKeyCredential;
  } catch (error) {
    throw toPasskeyError(error);
  } finally {
    if (current === controller) current = null;
  }
}

function toPasskeyError(cause: unknown): PasskeyError {
  if (cause instanceof PasskeyError) return cause;
  switch ((cause as { name?: unknown } | null)?.name) {
    // Browsers do not say whether the user refused, or whether there was no such passkey.
    case "NotAllowedError":
    case "AbortError":
      return new PasskeyError("cancelled", "The passkey was not used", { cause });
    case "SecurityError":
      return new PasskeyError("wrong_domain", "This domain may not use the passkey", { cause });
    case "InvalidStateError":
      return new PasskeyError("already_added", "This device has a passkey already", { cause });
    default:
      return new PasskeyError("unsupported", "This device cannot use passkeys", { cause });
  }
}

export function unsupported(): PasskeyError {
  return new PasskeyError("unsupported", "This passkey cannot derive keys");
}

function toCredentialDescriptor({
  id,
  transports,
}: PasskeyDescriptor): PublicKeyCredentialDescriptor {
  return {
    type: "public-key",
    id: copy(base64urlnopad.decode(id)),
    transports: transports as AuthenticatorTransport[],
  };
}

function hasFlag(authenticatorData: Uint8Array, flag: number): boolean {
  return ((authenticatorData[FLAGS_OFFSET] ?? 0) & flag) !== 0;
}

function copyOf(source: BufferSource): Uint8Array {
  return source instanceof ArrayBuffer
    ? new Uint8Array(source.slice())
    : new Uint8Array(source.buffer, source.byteOffset, source.byteLength).slice();
}

/** WebAuthn wants bytes that nothing else shares. */
function copy(bytes: Uint8Array): Uint8Array<ArrayBuffer> {
  return new Uint8Array(bytes);
}
