import { describe, expect, it } from "vitest";
import { generateKeyPair, randomTopic } from "../src/crypto.ts";
import { formatPairingUri, parsePairingUri } from "../src/uri.ts";

const params = {
  topic: randomTopic(),
  relayUrl: "wss://relay.example/path?region=eu&tier=1",
  appPublicKey: generateKeyPair().publicKey,
};
const uri = formatPairingUri(params);

describe("pairing URI", () => {
  it("survives a round trip", () => {
    expect(parsePairingUri(uri)).toEqual(params);
    expect(parsePairingUri(` ${uri}\n`)).toEqual(params);
  });

  it.each([
    ["another scheme", uri.replace("jabat:", "wc:")],
    ["an unknown version", uri.replace("@1?", "@2?")],
    ["a malformed topic", uri.replace(params.topic, "abc")],
    ["a truncated key", uri.slice(0, -2)],
    ["a missing relay", uri.replace("relay=", "other=")],
    ["an empty string", ""],
  ])("rejects %s", (_, malformed) => {
    expect(() => parsePairingUri(malformed)).toThrow(
      expect.objectContaining({ code: "invalid_uri" }),
    );
  });

  it("allows unencrypted relays on loopback only", () => {
    const withRelay = (relayUrl: string) => formatPairingUri({ ...params, relayUrl });
    expect(parsePairingUri(withRelay("ws://localhost:8787")).relayUrl).toBe("ws://localhost:8787");
    for (const relayUrl of ["ws://relay.example", "ws://localhost.evil.example", "https://a.b"]) {
      expect(() => parsePairingUri(withRelay(relayUrl))).toThrow("wss:");
    }
  });
});
