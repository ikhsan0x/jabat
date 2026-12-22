import { bytesToHex, hexToBytes } from "@noble/hashes/utils.js";
import { beforeEach, describe, expect, it } from "vitest";
import vectors from "../../../docs/test-vectors.json" with { type: "json" };
import { SecureChannel } from "../src/channel.ts";
import { deriveChannelKeys, generateKeyPair, type KeyPair, randomTopic } from "../src/crypto.ts";
import type { PeerMessage } from "../src/messages.ts";
import { formatPairingUri } from "../src/uri.ts";

const hello: PeerMessage = { type: "hello" };
const approve: PeerMessage = { type: "approve", accounts: ["eip155:1:0xabc"] };

describe("SecureChannel", () => {
  let appKeys: KeyPair;
  let topic: string;
  let app: SecureChannel;
  let wallet: SecureChannel;

  beforeEach(() => {
    appKeys = generateKeyPair();
    topic = randomTopic();
    const walletKeys = generateKeyPair();
    wallet = new SecureChannel("wallet", walletKeys, appKeys.publicKey, topic);
    const accepted = SecureChannel.accept(
      wallet.encrypt(hello, walletKeys.publicKey),
      appKeys,
      topic,
    );
    if (!accepted) throw new Error("The hello was not accepted");
    app = accepted;
  });

  it("carries messages both ways", () => {
    expect(app.decrypt(wallet.encrypt(approve))).toEqual(approve);
    expect(wallet.decrypt(app.encrypt({ type: "disconnect" }))).toEqual({ type: "disconnect" });
  });

  it("does not expose the content", () => {
    expect(wallet.encrypt(approve)).not.toContain("0xabc");
  });

  it("drops replayed and reordered messages", () => {
    const first = wallet.encrypt(approve);
    const second = wallet.encrypt(approve);
    expect(app.decrypt(second)).toEqual(approve);
    expect(app.decrypt(second)).toBeNull();
    expect(app.decrypt(first)).toBeNull();
  });

  it("drops messages reflected to their sender", () => {
    expect(app.decrypt(app.encrypt(approve))).toBeNull();
  });

  it("drops tampered messages and then keeps working", () => {
    const envelope = JSON.parse(wallet.encrypt(approve)) as { seq: number; box: string };
    const flipped = envelope.box.endsWith("0") ? "1" : "0";
    const forgeries = [
      { ...envelope, box: envelope.box.slice(0, -1) + flipped },
      { ...envelope, seq: 1_000_000 },
      { ...envelope, box: "not hex" },
      { ...envelope, box: "" },
    ];
    for (const forgery of forgeries) expect(app.decrypt(JSON.stringify(forgery))).toBeNull();
    expect(app.decrypt("not json")).toBeNull();
    expect(app.decrypt(JSON.stringify(envelope))).toEqual(approve);
  });

  it("does not accept a hello made without the pairing URI", () => {
    const strangerKeys = generateKeyPair();
    const stranger = new SecureChannel("wallet", strangerKeys, generateKeyPair().publicKey, topic);
    const forged = stranger.encrypt(hello, strangerKeys.publicKey);
    expect(SecureChannel.accept(forged, appKeys, topic)).toBeNull();
  });

  it("does not accept a hello meant for another topic", () => {
    const keys = generateKeyPair();
    const other = new SecureChannel("wallet", keys, appKeys.publicKey, randomTopic());
    expect(SecureChannel.accept(other.encrypt(hello, keys.publicKey), appKeys, topic)).toBeNull();
  });

  it("refuses public keys of low order", () => {
    expect(
      () => new SecureChannel("wallet", generateKeyPair(), new Uint8Array(32), topic),
    ).toThrow();
  });
});

describe("docs/test-vectors.json", () => {
  const keyPair = (side: { secretKey: string; publicKey: string }): KeyPair => ({
    secretKey: hexToBytes(side.secretKey),
    publicKey: hexToBytes(side.publicKey),
  });
  const app = keyPair(vectors.app);
  const wallet = keyPair(vectors.wallet);

  it("matches the URI", () => {
    const { topic, relayUrl, uri } = vectors;
    expect(formatPairingUri({ topic, relayUrl, appPublicKey: app.publicKey })).toBe(uri);
  });

  it("matches the derived keys", () => {
    const keys = deriveChannelKeys("app", app, wallet.publicKey, vectors.topic);
    expect(bytesToHex(keys.send)).toBe(vectors.appToWalletKey);
    expect(bytesToHex(keys.receive)).toBe(vectors.walletToAppKey);
  });

  it("matches the envelopes", () => {
    const appChannel = new SecureChannel("app", app, wallet.publicKey, vectors.topic);
    const walletChannel = new SecureChannel("wallet", wallet, app.publicKey, vectors.topic);
    expect(vectors.envelopes.length).toBeGreaterThan(0);
    for (const { from, envelope, message } of vectors.envelopes) {
      const receiver = from === "wallet" ? appChannel : walletChannel;
      expect(receiver.decrypt(JSON.stringify(envelope))).toEqual(message);
    }
  });
});
