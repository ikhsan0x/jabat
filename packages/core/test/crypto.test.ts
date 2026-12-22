import { bytesToHex, hexToBytes } from "@noble/hashes/utils.js";
import { describe, expect, it } from "vitest";
import vectors from "../../../docs/test-vectors.json" with { type: "json" };
import {
  derivePairingKeys,
  deriveSessionKeys,
  deriveSessionSecret,
  generateKeyPair,
  type KeyPair,
  type LinkKeys,
  open,
  randomSecret,
  seal,
} from "../src/crypto.ts";
import { parsePairingMessage, parseSessionMessage } from "../src/messages.ts";
import { formatPairingUri } from "../src/uri.ts";

describe("link keys", () => {
  const secret = randomSecret();
  const app = derivePairingKeys("app", secret);
  const wallet = derivePairingKeys("wallet", secret);

  it("let each side read what the other one sends", () => {
    expect(open(wallet.receive, seal(app.send, "hi", app.outbox), wallet.inbox)).toBe("hi");
    expect(open(app.receive, seal(wallet.send, "hi", wallet.outbox), app.inbox)).toBe("hi");
  });

  it("do not open what the same side sent, or what was meant for another topic", () => {
    const box = seal(app.send, "hi", app.outbox);
    expect(() => open(app.receive, box, app.inbox)).toThrow();
    expect(() => open(wallet.receive, box, app.inbox)).toThrow();
  });

  it("do not open tampered or malformed boxes", () => {
    const box = seal(app.send, "hi", app.outbox);
    const flipped = box.slice(0, -1) + (box.endsWith("0") ? "1" : "0");
    for (const bad of [flipped, box.slice(2), "", "not hex"]) {
      expect(() => open(wallet.receive, bad, wallet.inbox)).toThrow();
    }
  });

  it("differ between a pairing and a session, and between secrets", () => {
    const topics = [secret, randomSecret()].flatMap((value) => [
      derivePairingKeys("app", value).inbox,
      derivePairingKeys("app", value).outbox,
      deriveSessionKeys("app", value).inbox,
      deriveSessionKeys("app", value).outbox,
    ]);
    expect(new Set(topics).size).toBe(8);
  });
});

describe("session secret", () => {
  const app = generateKeyPair();
  const wallet = generateKeyPair();
  const pairing = randomSecret();

  it("is the same on both sides, and depends on every input", () => {
    const secret = deriveSessionSecret("app", app, wallet.publicKey, pairing);
    expect(deriveSessionSecret("wallet", wallet, app.publicKey, pairing)).toEqual(secret);
    const others = [
      deriveSessionSecret("app", app, wallet.publicKey, randomSecret()),
      deriveSessionSecret("app", app, generateKeyPair().publicKey, pairing),
      deriveSessionSecret("wallet", app, wallet.publicKey, pairing),
    ];
    for (const other of others) expect(other).not.toEqual(secret);
  });

  it("refuses public keys of low order", () => {
    expect(() => deriveSessionSecret("app", app, new Uint8Array(32), pairing)).toThrow();
  });
});

describe("docs/test-vectors.json", () => {
  const keyPair = (side: { secretKey: string; publicKey: string }): KeyPair => ({
    secretKey: hexToBytes(side.secretKey),
    publicKey: hexToBytes(side.publicKey),
  });
  const app = keyPair(vectors.app);
  const wallet = keyPair(vectors.wallet);
  const pairingSecret = hexToBytes(vectors.pairing.secret);
  const sessionSecret = hexToBytes(vectors.session.secret);

  const describeKeys = (keys: LinkKeys) => ({
    appInbox: keys.inbox,
    walletInbox: keys.outbox,
    appToWalletKey: bytesToHex(keys.send),
    walletToAppKey: bytesToHex(keys.receive),
  });

  it("matches the URI", () => {
    const { relayUrl, uri } = vectors.pairing;
    expect(formatPairingUri({ relayUrl, secret: pairingSecret })).toBe(uri);
  });

  it("matches the derived keys", () => {
    expect(vectors.pairing).toMatchObject(describeKeys(derivePairingKeys("app", pairingSecret)));
    expect(deriveSessionSecret("app", app, wallet.publicKey, pairingSecret)).toEqual(sessionSecret);
    expect(vectors.session).toMatchObject(describeKeys(deriveSessionKeys("app", sessionSecret)));
  });

  it("matches the messages", () => {
    const stages = [
      { stage: vectors.pairing, derive: derivePairingKeys, secret: pairingSecret },
      { stage: vectors.session, derive: deriveSessionKeys, secret: sessionSecret },
    ];
    for (const { stage, derive, secret } of stages) {
      expect(stage.messages.length).toBeGreaterThan(0);
      for (const { from, box, message } of stage.messages) {
        const receiver = derive(from === "app" ? "wallet" : "app", secret);
        const value = JSON.parse(open(receiver.receive, box, receiver.inbox));
        expect(value).toEqual(message);
        const parse = stage === vectors.pairing ? parsePairingMessage : parseSessionMessage;
        expect(parse(value)).toEqual(message);
      }
    }
  });
});
