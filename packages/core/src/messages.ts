import { isRecord } from "./protocol.ts";

/** How an app describes itself. Self-declared: wallets must not present it as verified. */
export interface AppMetadata {
  readonly name: string;
  readonly url: string;
  readonly description?: string;
  readonly icon?: string;
}

/** Messages of a pairing, encrypted with keys that anyone with the URI can derive. */
export type PairingMessage =
  | { type: "proposal"; publicKey: string; metadata: AppMetadata; chains: string[] }
  | { type: "cancel" }
  /** `lifetime` is how many seconds the session may last. */
  | { type: "approve"; publicKey: string; accounts: string[]; lifetime: number }
  | { type: "reject" };

/** Messages of a session, encrypted with keys that only the two peers can derive. */
export type SessionMessage =
  /** Tells the wallet that the app got its approval. */
  | { type: "ready" }
  | { type: "request"; id: string; chainId: string; method: string; params?: unknown }
  | { type: "result"; id: string; result: unknown }
  | { type: "error"; id: string; code: number; message: string }
  | { type: "disconnect" };

const CHAIN_ID = /^[-a-z0-9]{3,8}:[-_a-zA-Z0-9]{1,32}$/;
const ACCOUNT_ID = /^([-a-z0-9]{3,8}:[-_a-zA-Z0-9]{1,32}):[-.%a-zA-Z0-9]{1,128}$/;
const PUBLIC_KEY = /^[0-9a-f]{64}$/;
const REQUEST_ID = /^[0-9a-f]{32}$/;

/** Whether the value is a CAIP-2 chain id, such as `eip155:1`. */
export function isChainId(value: unknown): value is string {
  return matches(value, CHAIN_ID);
}

/** Whether the value is a CAIP-10 account id, such as `eip155:1:0xabc...`. */
export function isAccountId(value: unknown): value is string {
  return matches(value, ACCOUNT_ID);
}

export function isRequestId(value: unknown): value is string {
  return matches(value, REQUEST_ID);
}

/** Returns the CAIP-2 chain id of a CAIP-10 account id, or `null` if it is malformed. */
export function chainOf(account: string): string | null {
  return ACCOUNT_ID.exec(account)?.[1] ?? null;
}

function matches(value: unknown, pattern: RegExp): value is string {
  return typeof value === "string" && pattern.test(value);
}

export function isNonEmptyArrayOf<T>(
  value: unknown,
  guard: (item: unknown) => item is T,
): value is T[] {
  return Array.isArray(value) && value.length > 0 && value.every(guard);
}

export function parseMetadata(value: unknown): AppMetadata | null {
  if (!isRecord(value)) return null;
  const { name, url, description, icon } = value;
  if (typeof name !== "string" || typeof url !== "string") return null;
  return {
    name,
    url,
    ...(typeof description === "string" && { description }),
    ...(typeof icon === "string" && { icon }),
  };
}

/** Validates a decrypted message of a pairing. */
export function parsePairingMessage(value: unknown): PairingMessage | null {
  if (!isRecord(value)) return null;
  const { type, publicKey, chains, accounts, lifetime } = value;
  if (type === "cancel" || type === "reject") return { type };
  if (!matches(publicKey, PUBLIC_KEY)) return null;
  if (type === "proposal") {
    const metadata = parseMetadata(value.metadata);
    if (!metadata || !isNonEmptyArrayOf(chains, isChainId)) return null;
    return { type, publicKey, metadata, chains };
  }
  if (type === "approve") {
    if (!isNonEmptyArrayOf(accounts, isAccountId)) return null;
    if (typeof lifetime !== "number" || !(lifetime > 0)) return null;
    return { type, publicKey, accounts, lifetime };
  }
  return null;
}

/** Validates a decrypted message of a session. The peer is authenticated, but not trusted. */
export function parseSessionMessage(value: unknown): SessionMessage | null {
  if (!isRecord(value)) return null;
  const { type, id, chainId, method, params, code, message } = value;
  if (type === "ready" || type === "disconnect") return { type };
  if (!isRequestId(id)) return null;
  switch (type) {
    case "request":
      if (!isChainId(chainId) || typeof method !== "string") return null;
      return { type, id, chainId, method, ...(params !== undefined && { params }) };
    case "result":
      return { type, id, result: value.result };
    case "error":
      if (typeof code !== "number" || typeof message !== "string") return null;
      return { type, id, code, message };
    default:
      return null;
  }
}
