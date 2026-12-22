import { bytesToHex, hexToBytes } from "@noble/hashes/utils.js";
import {
  type ChannelKeys,
  deriveChannelKeys,
  type KeyPair,
  open,
  type Role,
  seal,
} from "./crypto.ts";
import { type PeerMessage, parsePeerMessage } from "./messages.ts";
import { parseJsonObject } from "./protocol.ts";

/** The payload a relay forwards. `key` is the wallet's public key, in its first message only. */
interface Envelope {
  readonly seq: number;
  readonly box: string;
  readonly key?: string;
}

function parseEnvelope(raw: string): Envelope | null {
  const value = parseJsonObject(raw);
  if (!value) return null;
  const { seq, box, key } = value;
  if (typeof seq !== "number" || !Number.isSafeInteger(seq) || typeof box !== "string") return null;
  return { seq, box, ...(typeof key === "string" && { key }) };
}

/** Encrypts and decrypts one pairing's messages. Performs no I/O. */
export class SecureChannel {
  readonly #keys: ChannelKeys;
  readonly #topic: string;
  #nextSeq = 0;
  #lastSeq = -1;

  constructor(role: Role, own: KeyPair, peerPublicKey: Uint8Array, topic: string) {
    this.#keys = deriveChannelKeys(role, own, peerPublicKey, topic);
    this.#topic = topic;
  }

  /**
   * Accepts the wallet's first message on the app side.
   *
   * Returns `null` for anything not sealed by someone who has seen the pairing URI.
   */
  static accept(raw: string, own: KeyPair, topic: string): SecureChannel | null {
    const key = parseEnvelope(raw)?.key;
    if (!key) return null;
    try {
      const channel = new SecureChannel("app", own, hexToBytes(key), topic);
      return channel.decrypt(raw)?.type === "hello" ? channel : null;
    } catch {
      return null;
    }
  }

  encrypt(message: PeerMessage, ownPublicKey?: Uint8Array): string {
    const seq = this.#nextSeq++;
    const envelope: Envelope = {
      seq,
      box: seal(this.#keys.send, JSON.stringify(message), this.#aad(seq)),
      ...(ownPublicKey && { key: bytesToHex(ownPublicKey) }),
    };
    return JSON.stringify(envelope);
  }

  /** Returns `null` for forged, replayed, reordered or malformed input. */
  decrypt(raw: string): PeerMessage | null {
    const envelope = parseEnvelope(raw);
    if (!envelope || envelope.seq <= this.#lastSeq) return null;
    let plaintext: string;
    try {
      plaintext = open(this.#keys.receive, envelope.box, this.#aad(envelope.seq));
    } catch {
      return null;
    }
    // Only authenticated messages may advance the counter.
    this.#lastSeq = envelope.seq;
    return parsePeerMessage(parseJsonObject(plaintext));
  }

  #aad(seq: number): string {
    return `jabat/1|${this.#topic}|${seq}`;
  }
}
