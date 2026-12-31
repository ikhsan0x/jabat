import { ed25519 } from "@noble/curves/ed25519.js";
import { secp256k1 } from "@noble/curves/secp256k1.js";
import { keccak_256 } from "@noble/hashes/sha3.js";
import {
  bytesToHex,
  concatBytes,
  hexToBytes,
  randomBytes,
  utf8ToBytes,
} from "@noble/hashes/utils.js";
import { base58 } from "@scure/base";
import { KISINODE_CHAIN_ID } from "./kisinode/address.ts";
import { isSignedOnKisinode } from "./kisinode/signature.ts";
import { askNode } from "./node-rpc.ts";
import { isRecord } from "./protocol.ts";
import type { RequestOptions, Session } from "./session.ts";

/** What an app wants the user to sign, before it knows the account. */
export interface SignInRequest {
  /** The host of the app, with its port if it is unusual, such as `app.example.com`. */
  readonly domain: string;
  /** The page that the user signs in to. Has to be on the domain. */
  readonly uri: string;
  /** Chosen by the server, and good for one sign-in. See {@link createNonce}. */
  readonly nonce: string;
  /** As `Date.toISOString` returns it, like `expirationTime`. */
  readonly issuedAt: string;
  readonly expirationTime?: string;
  /** A sentence for the user, in ASCII. */
  readonly statement?: string;
}

export interface SignInFields extends SignInRequest {
  /** CAIP-10 id of the account that signs in, on an `eip155` or `solana` chain. */
  readonly account: string;
}

/** What proves that the user signed in. Send both to your server. */
export interface SignInProof {
  readonly message: string;
  /** In hex for Ethereum and Kisinode, and in base58 for Solana. */
  readonly signature: string;
}

export type SignInErrorCode =
  /** The message is not one that Jabat creates. */
  | "invalid_message"
  /** The user signed in to another website. */
  | "wrong_domain"
  /** The nonce is not the one that the server gave out. */
  | "wrong_nonce"
  | "expired"
  /** Someone else signed the message, or it was changed. */
  | "invalid_signature";

export class SignInError extends Error {
  override readonly name = "SignInError";
  readonly code: SignInErrorCode;

  constructor(code: SignInErrorCode, message: string, options?: ErrorOptions) {
    super(message, options);
    this.code = code;
  }
}

const NONCE = /^[a-zA-Z0-9]{8,128}$/;
const DOMAIN = /^[^\s/?#@\\]{1,255}$/;
/** A line break could smuggle in another field. */
const STATEMENT = /^[\x20-\x7e]{1,500}$/;
const ISO_TIME = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z$/;

const SOLANA_NETWORKS: Readonly<Record<string, string>> = {
  "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp": "mainnet",
  "4uhcVJyU9pJkvQyS88uRDiswHXSCkY3z": "testnet",
  EtWTRABZaYq6iMfeYKouRu166VU2xqa1: "devnet",
};

/** Clocks differ. A message may come from this far in the future. */
const CLOCK_SKEW_MS = 5 * 60_000;
const DEFAULT_MAX_AGE_MS = 10 * 60_000;
/** What an ERC-1271 contract answers if it accepts a signature. Also the name of the function. */
const IS_VALID_SIGNATURE = "1626ba7e";

/** Returns a random nonce. Keep it with the visitor's session, and forget it after one use. */
export function createNonce(): string {
  return bytesToHex(randomBytes(16));
}

/** Whether the value is a request that can be turned into a message, and nothing more. */
export function isSignInRequest(value: unknown): value is SignInRequest {
  if (!isRecord(value)) return false;
  const { domain, uri, nonce, issuedAt, expirationTime, statement } = value;
  return (
    matches(domain, DOMAIN) &&
    typeof uri === "string" &&
    !/\s/.test(uri) &&
    hostOf(uri) === domain &&
    matches(nonce, NONCE) &&
    isTime(issuedAt) &&
    (expirationTime === undefined || isTime(expirationTime)) &&
    (statement === undefined || matches(statement, STATEMENT))
  );
}

/**
 * Returns the message to sign: "Sign-In with Ethereum" (ERC-4361), or its counterpart for Solana.
 *
 * Throws a {@link SignInError} if a field is not allowed.
 */
export function createSignInMessage(fields: SignInFields): string {
  const { account, domain, uri, nonce, issuedAt, expirationTime, statement } = fields;
  const [namespace, reference = "", address = ""] = account.split(":");
  const isEthereum =
    namespace === "eip155" && /^\d+$/.test(reference) && isEthereumAddress(address);
  const solanaNetwork =
    namespace === "solana" && isSolanaAddress(address) && SOLANA_NETWORKS[reference];
  if (!isSignInRequest(fields) || !(isEthereum || solanaNetwork)) {
    throw new SignInError("invalid_message", "The sign-in message has a field that is not allowed");
  }
  return [
    `${domain} wants you to sign in with your ${isEthereum ? "Ethereum" : "Solana"} account:`,
    isEthereum ? checksumAddress(address) : address,
    "",
    ...(statement === undefined ? [] : [statement]),
    // The two standards do not agree on what is left when there is no statement.
    ...(statement === undefined && !isEthereum ? [] : [""]),
    `URI: ${uri}`,
    "Version: 1",
    `Chain ID: ${isEthereum ? reference : solanaNetwork}`,
    `Nonce: ${nonce}`,
    `Issued At: ${issuedAt}`,
    ...(expirationTime === undefined ? [] : [`Expiration Time: ${expirationTime}`]),
  ].join("\n");
}

const MESSAGE = new RegExp(
  [
    "^(?<domain>[^\\n]+) wants you to sign in with your (?<kind>Ethereum|Solana) account:",
    "(?<address>[^\\n]+)",
    "(?:\\n(?<statement>[^\\n]+))?\\n?",
    "URI: (?<uri>[^\\n]+)",
    "Version: 1",
    "Chain ID: (?<chain>[^\\n]+)",
    "Nonce: (?<nonce>[^\\n]+)",
    "Issued At: (?<issuedAt>[^\\n]+?)(?:\\nExpiration Time: (?<expirationTime>[^\\n]+))?$",
  ].join("\\n"),
);

/** Reverses {@link createSignInMessage}. Returns `null` for every other text. */
export function parseSignInMessage(message: string): SignInFields | null {
  const groups = MESSAGE.exec(message)?.groups;
  if (!groups) return null;
  const { domain = "", kind, address, uri = "", chain, nonce = "", issuedAt = "" } = groups;
  const { statement, expirationTime } = groups;
  const reference =
    kind === "Ethereum"
      ? chain
      : Object.entries(SOLANA_NETWORKS).find(([, name]) => name === chain)?.[0];
  const fields: SignInFields = {
    account: `${kind === "Ethereum" ? "eip155" : "solana"}:${reference}:${address}`,
    domain,
    uri,
    nonce,
    issuedAt,
    ...(expirationTime !== undefined && { expirationTime }),
    ...(statement !== undefined && { statement }),
  };
  try {
    // Only what comes out again in the same way was understood completely.
    return createSignInMessage(fields) === message ? fields : null;
  } catch {
    return null;
  }
}

/** Asks a connected wallet to sign the message for one of its accounts. */
export async function requestSignIn(
  session: Pick<Session, "request">,
  account: string,
  request: SignInRequest,
  options?: RequestOptions,
): Promise<SignInProof> {
  const message = createSignInMessage({ ...request, account });
  const [namespace, reference, address = ""] = account.split(":");
  const chainId = `${namespace}:${reference}`;
  const bytes = utf8ToBytes(message);
  if (namespace === "solana") {
    const params = { message: base58.encode(bytes), pubkey: address };
    const answer = await session.request(
      { chainId, method: "solana_signMessage", params },
      options,
    );
    return { message, signature: isRecord(answer) ? String(answer.signature) : "" };
  }
  const params = [`0x${bytesToHex(bytes)}`, address];
  const answer = await session.request({ chainId, method: "personal_sign", params }, options);
  return { message, signature: String(answer) };
}

export interface VerifySignInOptions extends SignInProof {
  /** The host of your app. Never take it from the message or the request. */
  readonly domain: string;
  /** The nonce that you gave to this visitor. */
  readonly nonce: string;
  /** How old the message may be. Defaults to ten minutes. */
  readonly maxAgeMs?: number;
  /**
   * RPC URLs by CAIP-2 id. With one, contract accounts can sign in on that chain too (ERC-1271).
   * They have to be deployed already.
   *
   * Accounts of Kisinode (`eip155:5474`) need one, because only that network knows their keys. The
   * endpoint decides who gets in, so use one that you trust.
   */
  readonly rpcUrls?: Readonly<Record<string, string>>;
}

export interface SignedIn {
  /** CAIP-10 id of the account that signed. */
  readonly account: string;
  /** CAIP-2 id of its chain. */
  readonly chainId: string;
  readonly address: string;
}

/**
 * Checks on a server that the owner of an account signed in, and returns the account.
 *
 * Rejects with a {@link SignInError} in every other case. Forget the nonce afterwards, whatever the
 * outcome, or the same proof could be used again.
 */
export async function verifySignIn(options: VerifySignInOptions): Promise<SignedIn> {
  const { message, signature, domain, nonce, maxAgeMs = DEFAULT_MAX_AGE_MS, rpcUrls } = options;
  const fields = parseSignInMessage(message);
  if (!fields) throw new SignInError("invalid_message", "This is not a sign-in message");
  if (fields.domain !== domain) {
    throw new SignInError("wrong_domain", "The user signed in to another website");
  }
  if (!NONCE.test(nonce) || fields.nonce !== nonce) {
    throw new SignInError("wrong_nonce", "The nonce is not the one that was given out");
  }
  const age = Date.now() - Date.parse(fields.issuedAt);
  const isOver =
    fields.expirationTime !== undefined && Date.parse(fields.expirationTime) <= Date.now();
  if (age > maxAgeMs || age < -CLOCK_SKEW_MS || isOver) {
    throw new SignInError("expired", "The sign-in message is too old");
  }
  const [namespace, reference, address = ""] = fields.account.split(":");
  const chainId = `${namespace}:${reference}`;
  const rpcUrl = rpcUrls?.[chainId];
  if (chainId === KISINODE_CHAIN_ID && !rpcUrl) {
    const message = `Signatures of Kisinode need an RPC URL in rpcUrls["${chainId}"]`;
    throw new SignInError("invalid_signature", message);
  }
  const isValid =
    namespace === "solana"
      ? isSignedBySolana(address, message, signature)
      : (await isSignedByAccount(chainId, address, message, signature, rpcUrl)) ||
        (await isAcceptedByContract(address, message, signature, rpcUrl));
  if (!isValid) {
    throw new SignInError("invalid_signature", "The signature does not belong to the account");
  }
  return { account: fields.account, chainId, address };
}

function isSignedBySolana(address: string, message: string, signature: string): boolean {
  try {
    const [publicKey, bytes] = [base58.decode(address), base58.decode(signature)];
    return ed25519.verify(bytes, utf8ToBytes(message), publicKey, { zip215: false });
  } catch {
    return false;
  }
}

/** An address of Ethereum is not an account on Kisinode, so neither counts for the other. */
async function isSignedByAccount(
  chainId: string,
  address: string,
  message: string,
  signature: string,
  rpcUrl = "",
): Promise<boolean> {
  return chainId === KISINODE_CHAIN_ID
    ? isSignedOnKisinode(address, hashMessage(message), signature, rpcUrl)
    : isSignedByEthereum(address, message, signature);
}

function isSignedByEthereum(address: string, message: string, signature: string): boolean {
  try {
    const bytes = hexToBytes(signature.replace(/^0x/, ""));
    if (bytes.length !== 65) return false;
    const last = bytes[64] ?? 0;
    // Wallets number the two possible keys as 27 and 28, or as 0 and 1.
    const recovery = last >= 27 ? last - 27 : last;
    const publicKey = secp256k1.Signature.fromBytes(bytes.subarray(0, 64))
      .addRecoveryBit(recovery)
      .recoverPublicKey(hashMessage(message))
      .toBytes(false);
    const signer = bytesToHex(keccak_256(publicKey.subarray(1)).subarray(12));
    return `0x${signer}` === address.toLowerCase();
  } catch {
    return false;
  }
}

/** Asks a contract account whether it accepts the signature, as ERC-1271 defines it. */
async function isAcceptedByContract(
  address: string,
  message: string,
  signature: string,
  rpcUrl: string | undefined,
): Promise<boolean> {
  const bytes = signature.replace(/^0x/, "");
  if (!rpcUrl || !/^(?:[0-9a-f]{2}){1,4096}$/i.test(bytes)) return false;
  const word = (value: number): string => value.toString(16).padStart(64, "0");
  const data = [
    `0x${IS_VALID_SIGNATURE}`,
    bytesToHex(hashMessage(message)),
    word(64),
    word(bytes.length / 2),
    bytes.padEnd(Math.ceil(bytes.length / 64) * 64, "0"),
  ].join("");
  try {
    const answer = await askNode(rpcUrl, "eth_call", [{ to: address, data }, "latest"]);
    return answer === `0x${IS_VALID_SIGNATURE.padEnd(64, "0")}`;
  } catch {
    return false;
  }
}

/** Hashes a message the way `personal_sign` does (ERC-191). */
function hashMessage(message: string): Uint8Array {
  const bytes = utf8ToBytes(message);
  const prefix = utf8ToBytes(`\x19Ethereum Signed Message:\n${bytes.length}`);
  return keccak_256(concatBytes(prefix, bytes));
}

/** Returns the address with the capitals that protect it against typing errors (ERC-55). */
export function checksumAddress(address: string): string {
  const plain = address.slice(2).toLowerCase();
  const hash = bytesToHex(keccak_256(utf8ToBytes(plain)));
  const letters = Array.from(plain, (letter, index) =>
    Number.parseInt(hash[index] ?? "0", 16) >= 8 ? letter.toUpperCase() : letter,
  );
  return `0x${letters.join("")}`;
}

function isEthereumAddress(value: string): boolean {
  return /^0x[0-9a-fA-F]{40}$/.test(value);
}

function isSolanaAddress(value: string): boolean {
  try {
    return base58.decode(value).length === 32;
  } catch {
    return false;
  }
}

function isTime(value: unknown): boolean {
  return matches(value, ISO_TIME) && !Number.isNaN(Date.parse(value));
}

function hostOf(uri: string): string | null {
  try {
    const { protocol, host } = new URL(uri);
    return protocol === "https:" || protocol === "http:" ? host : null;
  } catch {
    return null;
  }
}

function matches(value: unknown, pattern: RegExp): value is string {
  return typeof value === "string" && pattern.test(value);
}
