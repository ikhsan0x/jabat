import { bytesToHex, hexToBytes } from "@noble/hashes/utils.js";
import { JabatError } from "./errors.ts";

export const PROTOCOL_VERSION = 1;

/** What a wallet learns by scanning the QR code or following the deep link. */
export interface PairingParams {
  readonly relayUrl: string;
  /** 32 bytes, from which the topics and keys of the pairing are derived. */
  readonly secret: Uint8Array;
}

/** Formats `jabat:<secret>@<version>?relay=<url>`. */
export function formatPairingUri({ relayUrl, secret }: PairingParams): string {
  const query = new URLSearchParams({ relay: relayUrl });
  return `jabat:${bytesToHex(secret)}@${PROTOCOL_VERSION}?${query}`;
}

export function parsePairingUri(uri: string): PairingParams {
  const match = /^jabat:([^@?]*)@(\d+)\?(.*)$/.exec(uri.trim());
  if (!match) throw new JabatError("invalid_uri", "Not a Jabat pairing URI");
  const [, secret = "", version, search] = match;
  if (Number(version) !== PROTOCOL_VERSION) {
    throw new JabatError("invalid_uri", `Unsupported protocol version: ${version}`);
  }
  const relayUrl = new URLSearchParams(search).get("relay");
  if (!relayUrl || !/^[0-9a-f]{64}$/.test(secret)) {
    throw new JabatError("invalid_uri", "Malformed pairing URI");
  }
  assertRelayUrl(relayUrl);
  return { relayUrl, secret: hexToBytes(secret) };
}

/** Requires `wss:`, except on loopback hosts used during development. */
export function assertRelayUrl(relayUrl: string): void {
  let url: URL;
  try {
    url = new URL(relayUrl);
  } catch (cause) {
    throw new JabatError("invalid_uri", "Relay URL is not a valid URL", { cause });
  }
  const isLoopback = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (url.protocol !== "wss:" && !(url.protocol === "ws:" && isLoopback)) {
    throw new JabatError("invalid_uri", "Relay URL must use wss:");
  }
}
