import { describe, expect, it } from "vitest";
import { randomSecret } from "../src/crypto.ts";
import { formatPairingUri, parsePairingUri } from "../src/uri.ts";

const params = { relayUrl: "wss://relay.example/path?region=eu&tier=1", secret: randomSecret() };
const uri = formatPairingUri(params);

describe("pairing URI", () => {
  it("survives a round trip", () => {
    expect(parsePairingUri(uri)).toEqual(params);
    expect(parsePairingUri(` ${uri}\n`)).toEqual(params);
  });

  it.each([
    ["another scheme", uri.replace("jabat:", "wc:")],
    ["an unknown version", uri.replace("@1?", "@2?")],
    ["a truncated secret", uri.replace(/[0-9a-f]@/, "@")],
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
