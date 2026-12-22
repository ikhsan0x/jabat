import { isRecord } from "./protocol.ts";

/** How an app describes itself. Self-declared: wallets must not present it as verified. */
export interface AppMetadata {
  readonly name: string;
  readonly url: string;
  readonly description?: string;
  readonly icon?: string;
}

/** Messages exchanged end to end between the app and the wallet. */
export type PeerMessage =
  | { type: "hello" }
  | { type: "proposal"; metadata: AppMetadata; chains: string[] }
  | { type: "approve"; accounts: string[] }
  | { type: "reject" }
  | { type: "request"; id: number; chainId: string; method: string; params?: unknown }
  | { type: "result"; id: number; result: unknown }
  | { type: "error"; id: number; code: number; message: string }
  | { type: "disconnect" };

const CHAIN_ID = /^[-a-z0-9]{3,8}:[-_a-zA-Z0-9]{1,32}$/;
const ACCOUNT_ID = /^([-a-z0-9]{3,8}:[-_a-zA-Z0-9]{1,32}):[-.%a-zA-Z0-9]{1,128}$/;

/** Whether the value is a CAIP-2 chain id, such as `eip155:1`. */
export function isChainId(value: unknown): value is string {
  return typeof value === "string" && CHAIN_ID.test(value);
}

/** Returns the CAIP-2 chain id of a CAIP-10 account id, or `null` if it is malformed. */
export function chainOf(account: string): string | null {
  return ACCOUNT_ID.exec(account)?.[1] ?? null;
}

function isAccountId(value: unknown): value is string {
  return typeof value === "string" && ACCOUNT_ID.test(value);
}

function isNonEmptyArrayOf<T>(value: unknown, guard: (item: unknown) => item is T): value is T[] {
  return Array.isArray(value) && value.length > 0 && value.every(guard);
}

function parseMetadata(value: unknown): AppMetadata | null {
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

/** Validates a decrypted message. The peer is authenticated, but not trusted. */
export function parsePeerMessage(value: unknown): PeerMessage | null {
  if (!isRecord(value)) return null;
  const { type, id } = value;
  switch (type) {
    case "hello":
    case "reject":
    case "disconnect":
      return { type };
    case "proposal": {
      const metadata = parseMetadata(value.metadata);
      if (!metadata || !isNonEmptyArrayOf(value.chains, isChainId)) return null;
      return { type, metadata, chains: value.chains };
    }
    case "approve":
      if (!isNonEmptyArrayOf(value.accounts, isAccountId)) return null;
      return { type, accounts: value.accounts };
  }
  if (typeof id !== "number" || !Number.isSafeInteger(id)) return null;
  switch (type) {
    case "request": {
      const { chainId, method, params } = value;
      if (!isChainId(chainId) || typeof method !== "string") return null;
      return { type, id, chainId, method, ...(params !== undefined && { params }) };
    }
    case "result":
      return { type, id, result: value.result };
    case "error": {
      const { code, message } = value;
      if (typeof code !== "number" || typeof message !== "string") return null;
      return { type, id, code, message };
    }
    default:
      return null;
  }
}
