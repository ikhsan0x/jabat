/**
 * Frames exchanged between a client and a relay.
 *
 * The relay only ever sees topics and opaque payloads. See docs/PROTOCOL.md.
 */

/** Sent by a client to a relay. */
export type ClientFrame =
  | { type: "subscribe"; id: number; topic: string }
  /** `ttl` is how many seconds the relay keeps the payload for a subscriber that is away. */
  | { type: "publish"; id: number; topic: string; payload: string; ttl: number }
  /** Tells the relay that a message was handled, so that it can forget it. */
  | { type: "received"; topic: string; message: number }
  /** Asks to be told about messages that wait, by a POST request to the URL. */
  | { type: "notify"; id: number; topic: string; url: string; ttl: number }
  | { type: "ping"; id: number };

export type RelayErrorCode =
  "invalid_frame" | "too_many_topics" | "mailbox_full" | "push_not_allowed";

/** Sent by a relay to a client. */
export type RelayFrame =
  /** The frame with this id was handled. Stored messages arrive before the ack of a subscribe. */
  | { type: "ack"; id: number }
  | { type: "message"; topic: string; message: number; payload: string }
  | { type: "error"; id: number | null; code: RelayErrorCode };

/** The longest that a relay keeps a message. */
export const MAX_TTL_SECONDS: number = 24 * 60 * 60;
/** The longest that a relay remembers whom to notify. */
export const MAX_NOTIFY_SECONDS: number = 7 * 24 * 60 * 60;
const MAX_URL_LENGTH = 2048;

const TOPIC_PATTERN = /^[0-9a-f]{64}$/;

export function isTopic(value: unknown): value is string {
  return typeof value === "string" && TOPIC_PATTERN.test(value);
}

/** Parses untrusted JSON into a plain object, or returns `null`. */
export function parseJsonObject(raw: string): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(raw);
    return isRecord(value) ? value : null;
  } catch {
    return null;
  }
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isInteger(value: unknown): value is number {
  return Number.isSafeInteger(value);
}

/** Parses an untrusted frame received by a relay. */
export function parseClientFrame(raw: string): ClientFrame | null {
  const frame = parseJsonObject(raw);
  if (!frame) return null;
  const { type, id, topic, payload, ttl, message, url } = frame;
  if (type === "ping") return isInteger(id) ? { type, id } : null;
  if (!isTopic(topic)) return null;
  if (type === "received") return isInteger(message) ? { type, topic, message } : null;
  if (!isInteger(id)) return null;
  if (type === "subscribe") return { type, id, topic };
  if (type === "publish" && typeof payload === "string" && isInteger(ttl) && ttl > 0) {
    return { type, id, topic, payload, ttl: Math.min(ttl, MAX_TTL_SECONDS) };
  }
  if (type === "notify" && typeof url === "string" && isInteger(ttl) && ttl > 0) {
    if (url.length > MAX_URL_LENGTH) return null;
    return { type, id, topic, url, ttl: Math.min(ttl, MAX_NOTIFY_SECONDS) };
  }
  return null;
}

/** Parses an untrusted frame received by a client. */
export function parseRelayFrame(raw: string): RelayFrame | null {
  const frame = parseJsonObject(raw);
  if (!frame) return null;
  const { type, id, topic, message, payload, code } = frame;
  if (type === "ack" && isInteger(id)) return { type, id };
  if (type === "message" && isTopic(topic) && isInteger(message) && typeof payload === "string") {
    return { type, topic, message, payload };
  }
  if (type === "error" && typeof code === "string") {
    return { type, id: isInteger(id) ? id : null, code: code as RelayErrorCode };
  }
  return null;
}
