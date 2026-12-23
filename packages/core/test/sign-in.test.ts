import { ed25519 } from "@noble/curves/ed25519.js";
import { utf8ToBytes } from "@noble/hashes/utils.js";
import { base58 } from "@scure/base";
import { createSignInMessageText } from "@solana/wallet-standard-util";
import { encodeFunctionData, hashMessage, parseAbi } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { createSiweMessage, parseSiweMessage } from "viem/siwe";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  checksumAddress,
  createNonce,
  createSignInMessage,
  isSignInRequest,
  parseSignInMessage,
  requestSignIn,
  type SignInFields,
  type SignInRequest,
  verifySignIn,
} from "../src/sign-in.ts";

const owner = privateKeyToAccount(generatePrivateKey());
const solanaKey = ed25519.keygen();
const solanaAddress = base58.encode(solanaKey.publicKey);
const ethereum = `eip155:1:${owner.address}`;
const solana = `solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp:${solanaAddress}`;
const MINUTE = 60_000;

const inMinutes = (minutes: number) => new Date(Date.now() + minutes * MINUTE).toISOString();
const ask = (changes: Partial<SignInRequest> = {}): SignInRequest => ({
  domain: "app.example",
  uri: "https://app.example/login",
  nonce: "abcdef123456",
  issuedAt: new Date().toISOString(),
  ...changes,
});
const expected = { domain: "app.example", nonce: "abcdef123456" };

const signEthereum = (message: string) => owner.signMessage({ message });
const signSolana = (message: string) =>
  base58.encode(ed25519.sign(utf8ToBytes(message), solanaKey.secretKey));

describe("the message", () => {
  const variants: Partial<SignInRequest>[] = [
    {},
    { statement: "I accept the terms: https://app.example/tos" },
    { expirationTime: inMinutes(5) },
    { statement: "Hi", expirationTime: inMinutes(5) },
    { domain: "localhost:5173", uri: "http://localhost:5173/" },
  ];

  it.each(variants)("is the one that viem creates for Ethereum: %j", (changes) => {
    const { issuedAt, expirationTime, ...request } = ask(changes);
    const message = createSignInMessage({ ...ask(changes), issuedAt, account: ethereum });
    expect(message).toBe(
      createSiweMessage({
        ...request,
        address: owner.address,
        chainId: 1,
        version: "1",
        issuedAt: new Date(issuedAt),
        ...(expirationTime && { expirationTime: new Date(expirationTime) }),
      }),
    );
    expect(parseSiweMessage(message)).toMatchObject({ address: owner.address, chainId: 1 });
  });

  it.each(variants)("is the one that the Solana library creates: %j", (changes) => {
    const request = ask(changes);
    expect(createSignInMessage({ ...request, account: solana })).toBe(
      createSignInMessageText({
        ...request,
        address: solanaAddress,
        version: "1",
        chainId: "mainnet",
      }),
    );
  });

  it.each(variants)("can be read again: %j", (changes) => {
    for (const account of [ethereum, solana]) {
      const fields: SignInFields = { ...ask(changes), account };
      expect(parseSignInMessage(createSignInMessage(fields))).toEqual(fields);
    }
  });

  it("writes the address with its checksum, however the wallet writes it", () => {
    const message = createSignInMessage({ ...ask(), account: ethereum.toLowerCase() });
    expect(message).toContain(`\n${owner.address}\n`);
    // From ERC-55.
    for (const address of [
      "0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed",
      "0xfB6916095ca1df60bB79Ce92cE3Ea74c37c5d359",
    ]) {
      expect(checksumAddress(address.toLowerCase())).toBe(address);
    }
  });

  it("cannot have fields smuggled in", () => {
    for (const changes of [
      { statement: "Hi\n\nURI: https://evil.example" },
      { domain: "app.example\nevil" },
      { domain: "app.example wants", uri: "https://app.example wants" },
      { domain: "user@app.example" },
      { uri: "https://evil.example/" },
      { uri: "javascript:alert(1)" },
      { uri: "https://app.example/\nNonce: 1" },
      { nonce: "short" },
      { nonce: "abcdef123456\nIssued At: x" },
      { issuedAt: "yesterday" },
      { issuedAt: "2026-13-45T00:00:00Z" },
      { expirationTime: "never" },
      { statement: "" },
    ]) {
      const request = ask(changes);
      expect(isSignInRequest(request)).toBe(false);
      expect(() => createSignInMessage({ ...request, account: ethereum })).toThrow("not allowed");
    }
    for (const account of [
      "eip155:1:0x12",
      "eip155:x:0x12",
      "cosmos:hub:abc",
      "solana:x:abc",
      "",
    ]) {
      expect(() => createSignInMessage({ ...ask(), account })).toThrow("not allowed");
    }
  });

  it("is refused when it says more than Jabat understands", () => {
    const message = createSignInMessage({ ...ask(), account: ethereum });
    for (const other of [
      `${message}\nNot Before: ${inMinutes(1)}`,
      `${message}\nResources:\n- https://evil.example`,
      `${message}\n`,
      `https://${message}`,
      message.replace("Version: 1", "Version: 2"),
      message.replace(owner.address, owner.address.toLowerCase()),
      message.replace("Chain ID: 1", "Chain ID: 1 "),
      "Hello",
      "",
    ]) {
      expect(parseSignInMessage(other)).toBeNull();
    }
  });
});

describe("verifySignIn", () => {
  const messageFor = (account: string, changes?: Partial<SignInRequest>) =>
    createSignInMessage({ ...ask(changes), account });
  afterEach(() => vi.unstubAllGlobals());

  it("accepts the owner of an account, on both kinds of chains", async () => {
    const message = messageFor(ethereum);
    const signature = await signEthereum(message);
    await expect(verifySignIn({ message, signature, ...expected })).resolves.toEqual({
      account: ethereum,
      chainId: "eip155:1",
      address: owner.address,
    });
    // Some wallets, such as hardware ones, count from 0 and not from 27.
    const other = signature.replace(/1b$/, "00").replace(/1c$/, "01");
    expect(other).not.toBe(signature);
    await expect(verifySignIn({ message, signature: other, ...expected })).resolves.toBeDefined();

    const text = messageFor(solana);
    await expect(
      verifySignIn({ message: text, signature: signSolana(text), ...expected }),
    ).resolves.toMatchObject({ address: solanaAddress });
  });

  it("refuses everyone else", async () => {
    const stranger = privateKeyToAccount(generatePrivateKey());
    const message = messageFor(ethereum);
    const good = await signEthereum(message);
    for (const signature of [
      await stranger.signMessage({ message }),
      await signEthereum(`${message} `),
      good.slice(0, -2),
      `${good}00`,
      good.replace(/..$/, "05"),
      `0x${"00".repeat(65)}`,
      "0x",
      "",
      "nonsense",
      signSolana(message),
    ]) {
      await expect(verifySignIn({ message, signature, ...expected })).rejects.toMatchObject({
        code: "invalid_signature",
      });
    }
    const text = messageFor(solana);
    for (const signature of [
      base58.encode(ed25519.sign(utf8ToBytes(text), ed25519.keygen().secretKey)),
      signSolana(`${text} `),
      base58.encode(new Uint8Array(64)),
      "",
      good,
    ]) {
      await expect(verifySignIn({ message: text, signature, ...expected })).rejects.toMatchObject({
        code: "invalid_signature",
      });
    }
  });

  it("refuses a proof for another website, or for another visitor", async () => {
    const message = messageFor(ethereum);
    const proof = { message, signature: await signEthereum(message) };
    const check = (changes: object) => verifySignIn({ ...proof, ...expected, ...changes });
    await expect(check({ domain: "evil.example" })).rejects.toMatchObject({ code: "wrong_domain" });
    await expect(check({ domain: "example" })).rejects.toMatchObject({ code: "wrong_domain" });
    await expect(check({ nonce: "fedcba654321" })).rejects.toMatchObject({ code: "wrong_nonce" });
    // A server that lost the nonce must not accept a message without a real one.
    await expect(check({ nonce: "" })).rejects.toMatchObject({ code: "wrong_nonce" });
    await expect(check({ nonce: undefined })).rejects.toMatchObject({ code: "wrong_nonce" });
  });

  it("refuses a proof that is too old, or from the future", async () => {
    const check = async (changes: Partial<SignInRequest>, options: object = {}) => {
      const message = messageFor(ethereum, changes);
      const signature = await signEthereum(message);
      return verifySignIn({ message, signature, ...expected, ...options });
    };
    await expect(check({ issuedAt: inMinutes(-9) })).resolves.toBeDefined();
    await expect(check({ issuedAt: inMinutes(-11) })).rejects.toMatchObject({ code: "expired" });
    await expect(check({ issuedAt: inMinutes(-2) }, { maxAgeMs: MINUTE })).rejects.toMatchObject({
      code: "expired",
    });
    await expect(check({ issuedAt: inMinutes(2) })).resolves.toBeDefined();
    await expect(check({ issuedAt: inMinutes(9) })).rejects.toMatchObject({ code: "expired" });
    await expect(check({ expirationTime: inMinutes(-1) })).rejects.toMatchObject({
      code: "expired",
    });
  });

  describe("with a contract account", () => {
    const contract = "eip155:10:0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed";
    const rpcUrls = { "eip155:10": "https://optimism.example" };
    let answer: unknown;
    const fetch = vi.fn(async (_url: string, _init: RequestInit) => Response.json(answer));
    const message = messageFor(contract);
    const check = (options: object = { rpcUrls }) =>
      verifySignIn({ message, signature: "0x1234", ...expected, ...options });

    beforeEach(() => {
      fetch.mockClear();
      vi.stubGlobal("fetch", fetch);
    });

    it("asks the contract on its own chain, the way viem does", async () => {
      answer = { result: `0x1626ba7e${"00".repeat(28)}` };
      await expect(check()).resolves.toMatchObject({ account: contract });
      const [url, init] = fetch.mock.lastCall ?? [];
      expect(url).toBe("https://optimism.example");
      const [{ to, data }] = JSON.parse(String(init?.body)).params;
      expect(to).toBe(contract.split(":")[2]);
      expect(data).toBe(
        encodeFunctionData({
          abi: parseAbi(["function isValidSignature(bytes32,bytes)"]),
          args: [hashMessage(message), "0x1234"],
        }),
      );
    });

    it("refuses when the contract does, or when nobody can be asked", async () => {
      for (const result of ["0x", `0x${"00".repeat(32)}`, `0x${"ff".repeat(32)}`, "0x1626ba7e"]) {
        answer = { result };
        await expect(check()).rejects.toMatchObject({ code: "invalid_signature" });
      }
      answer = { error: { message: "execution reverted" } };
      await expect(check()).rejects.toMatchObject({ code: "invalid_signature" });
      fetch.mockRejectedValueOnce(new Error("offline"));
      await expect(check()).rejects.toMatchObject({ code: "invalid_signature" });
      fetch.mockClear();
      await expect(check({ rpcUrls: { "eip155:1": "https://x.example" } })).rejects.toThrow();
      await expect(check({})).rejects.toThrow();
      expect(fetch).not.toHaveBeenCalled();
    });
  });
});

it("requestSignIn asks each kind of wallet in its own way", async () => {
  const request = vi.fn(async ({ method, params }: { method: string; params?: unknown }) => {
    if (method === "personal_sign") {
      const [message] = params as [`0x${string}`];
      return owner.signMessage({ message: { raw: message } });
    }
    const { message, pubkey } = params as { message: string; pubkey: string };
    expect(pubkey).toBe(solanaAddress);
    const bytes = base58.decode(message);
    return { signature: base58.encode(ed25519.sign(bytes, solanaKey.secretKey)) };
  });
  for (const account of [ethereum, solana]) {
    const proof = await requestSignIn({ request }, account, ask());
    await expect(verifySignIn({ ...proof, ...expected })).resolves.toMatchObject({ account });
  }
  expect(request.mock.calls.map(([{ method }]) => method)).toEqual([
    "personal_sign",
    "solana_signMessage",
  ]);
});

it("nonces are long, and never the same", () => {
  const nonces = Array.from({ length: 100 }, createNonce);
  expect(new Set(nonces).size).toBe(100);
  for (const nonce of nonces) expect(nonce).toMatch(/^[0-9a-f]{32}$/);
});
