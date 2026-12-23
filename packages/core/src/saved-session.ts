import { bytesToHex, hexToBytes } from "@noble/hashes/utils.js";
import type { Capabilities } from "./calls.ts";
import type { Role } from "./crypto.ts";
import { JabatError } from "./errors.ts";
import {
  type AppMetadata,
  isAccountId,
  isCapabilities,
  isNonEmptyArrayOf,
  isRequestId,
  parseMetadata,
} from "./messages.ts";
import { parseJsonObject } from "./protocol.ts";
import { assertRelayUrl } from "./uri.ts";

/** What either side needs to pick up a session again. */
export interface SessionRecord {
  readonly relayUrl: string;
  readonly secret: Uint8Array;
  readonly accounts: readonly string[];
  readonly expiresAt: number;
  /** What the wallet said that it can do. Only the app needs it. */
  readonly capabilities?: Capabilities;
}

export interface WalletSessionRecord extends SessionRecord {
  readonly metadata: AppMetadata;
  /** When to give up on an app that never got the approval, or `null` once it has. */
  readonly confirmBy: number | null;
  /** Ids of the requests that the user has already seen. */
  readonly seenRequests: readonly string[];
}

const FORMAT_VERSION = 1;

/** No session lasts longer than this, whatever the wallet offers. */
export const MAX_LIFETIME_SECONDS: number = 7 * 24 * 60 * 60;

export function serializeRecord(role: Role, record: SessionRecord | WalletSessionRecord): string {
  return JSON.stringify({
    version: FORMAT_VERSION,
    role,
    ...record,
    secret: bytesToHex(record.secret),
  });
}

/** Reads a saved session. Throws when it is not one, or when it has expired. */
export function parseAppRecord(saved: string): SessionRecord {
  return parseRecord("app", saved).record;
}

/** Like {@link parseAppRecord}, for the wallet's side. */
export function parseWalletRecord(saved: string): WalletSessionRecord {
  const { record, value } = parseRecord("wallet", saved);
  const { confirmBy, seenRequests } = value;
  const metadata = parseMetadata(value.metadata);
  if (!metadata || !Array.isArray(seenRequests)) throw malformed();
  if (confirmBy !== null) {
    if (typeof confirmBy !== "number") throw malformed();
    assertNotExpired(confirmBy);
  }
  return { ...record, metadata, confirmBy, seenRequests: seenRequests.filter(isRequestId) };
}

function parseRecord(
  role: Role,
  saved: string,
): { record: SessionRecord; value: Record<string, unknown> } {
  const value = parseJsonObject(saved);
  if (value?.version !== FORMAT_VERSION || value.role !== role) throw malformed();
  const { relayUrl, secret, accounts, expiresAt, capabilities } = value;
  if (
    typeof relayUrl !== "string" ||
    typeof secret !== "string" ||
    !/^[0-9a-f]{64}$/.test(secret) ||
    !isNonEmptyArrayOf(accounts, isAccountId) ||
    typeof expiresAt !== "number"
  ) {
    throw malformed();
  }
  assertRelayUrl(relayUrl);
  assertNotExpired(expiresAt);
  const record = {
    relayUrl,
    secret: hexToBytes(secret),
    accounts,
    expiresAt,
    ...(isCapabilities(capabilities) && { capabilities }),
  };
  return { record, value };
}

function assertNotExpired(deadline: number): void {
  if (deadline <= Date.now()) throw new JabatError("expired", "The session has expired");
}

function malformed(): JabatError {
  return new JabatError("invalid_argument", "Not a saved Jabat session");
}
