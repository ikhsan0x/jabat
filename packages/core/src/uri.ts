import { bytesToHex, hexToBytes } from "@noble/hashes/utils.js";
import { JabatError } from "./errors.ts";
import { isTopic } from "./protocol.ts";

export const PROTOCOL_VERSION = 1;

/** What a wallet learns by scanning the QR code or following the deep link. */
export interface PairingParams {
  readonly topic: string;
  readonly relayUrl: string;
  readonly appPublicKey: Uint8Array;
}

/** Formats `jabat:<topic>@<version>?relay=<url>&key=<hex>`. Treat the result as a secret. */
export function formatPairingUri({ topic, relayUrl, appPublicKey }: PairingParams): string {
  const query = new URLSearchParams({ relay: relayUrl, key: bytesToHex(appPublicKey) });
  return `jabat:${topic}@${PROTOCOL_VERSION}?${query}`;
}

export function parsePairingUri(uri: string): PairingParams {
  const match = /^jabat:([^@?]*)@(\d+)\?(.*)$/.exec(uri.trim());
  if (!match) throw new JabatError("invalid_uri", "Not a Jabat pairing URI");
  const [, topic, version, search] = match;
  if (Number(version) !== PROTOCOL_VERSION) {
    throw new JabatError("invalid_uri", `Unsupported protocol version: ${version}`);
  }
  const query = new URLSearchParams(search);
  const relayUrl = query.get("relay");
  const key = query.get("key");
  if (!isTopic(topic) || !relayUrl || !key || !/^[0-9a-f]{64}$/.test(key)) {
    throw new JabatError("invalid_uri", "Malformed pairing URI");
  }
  assertRelayUrl(relayUrl);
  return { topic, relayUrl, appPublicKey: hexToBytes(key) };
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
