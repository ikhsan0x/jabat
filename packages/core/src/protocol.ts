/**
 * Frames exchanged between a client and a relay.
 *
 * The relay only ever sees topics and opaque payloads. See docs/PROTOCOL.md.
 */

/** Sent by a client to a relay. */
export type ClientFrame =
  | { type: "subscribe"; id: number; topic: string }
  | { type: "publish"; id: number; topic: string; payload: string };

export type RelayErrorCode =
  "invalid_frame" | "too_many_topics" | "not_subscribed" | "peer_offline";

/** Sent by a relay to a client. */
export type RelayFrame =
  | { type: "ack"; id: number }
  | { type: "message"; topic: string; payload: string }
  /** Every other subscriber of the topic is gone. */
  | { type: "peer_left"; topic: string }
  | { type: "error"; id: number | null; code: RelayErrorCode };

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

/** Parses an untrusted frame received by a relay. */
export function parseClientFrame(raw: string): ClientFrame | null {
  const frame = parseJsonObject(raw);
  if (!frame) return null;
  const { type, id, topic, payload } = frame;
  if (!Number.isSafeInteger(id) || !isTopic(topic)) return null;
  if (type === "subscribe") return { type, id: id as number, topic };
  if (type === "publish" && typeof payload === "string") {
    return { type, id: id as number, topic, payload };
  }
  return null;
}

/** Parses an untrusted frame received by a client. */
export function parseRelayFrame(raw: string): RelayFrame | null {
  const frame = parseJsonObject(raw);
  if (!frame) return null;
  const { type, id, topic, payload, code } = frame;
  if (type === "ack" && Number.isSafeInteger(id)) return { type, id: id as number };
  if (type === "message" && isTopic(topic) && typeof payload === "string") {
    return { type, topic, payload };
  }
  if (type === "peer_left" && isTopic(topic)) return { type, topic };
  if (type === "error" && typeof code === "string") {
    return {
      type,
      id: Number.isSafeInteger(id) ? (id as number) : null,
      code: code as RelayErrorCode,
    };
  }
  return null;
}
