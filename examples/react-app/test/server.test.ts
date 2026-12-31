import { createSignInMessage } from "@jabat/core";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import key from "../../../packages/core/test/kisinode-key.json" with { type: "json" };
import { createServer } from "../server.ts";

const domain = "app.example";
const origin = `https://${domain}`;
const owner = privateKeyToAccount(generatePrivateKey());
const server = createServer({ domain, secret: "s".repeat(32) });

/** A browser that keeps the cookies. */
class Visitor {
  readonly cookies = new Map<string, string>();
  flags = "";

  async send(path: string, body?: object, headers: Record<string, string> = { origin }) {
    const cookie = [...this.cookies].map(([name, value]) => `${name}=${value}`).join("; ");
    const response = await server(
      new Request(`${origin}/api/${path}`, {
        headers: { cookie, ...headers },
        ...(body && { method: "POST", body: JSON.stringify(body) }),
      }),
    );
    for (const set of response.headers.getSetCookie()) {
      const [, name = "", value = "", flags = ""] = /^([^=]+)=([^;]*); (.*)$/.exec(set) ?? [];
      this.flags = flags;
      if (value) this.cookies.set(name, value);
      else this.cookies.delete(name);
    }
    return { status: response.status, ...(await response.json()) };
  }

  /** Gets a nonce and signs it. */
  async sign(website = domain) {
    const { nonce } = await this.send("nonce");
    const message = createSignInMessage({
      account: `eip155:1:${owner.address}`,
      domain: website,
      uri: `https://${website}/`,
      nonce,
      issuedAt: new Date().toISOString(),
    });
    return { message, signature: await owner.signMessage({ message }) };
  }
}

let visitor: Visitor;
beforeEach(() => {
  visitor = new Visitor();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("the server of the demo", () => {
  it("remembers who signed in, until they sign out", async () => {
    expect(await visitor.send("session")).toEqual({ status: 200, address: null });
    const proof = await visitor.sign();
    const { address } = owner;
    expect(await visitor.send("sign-in", proof)).toEqual({ status: 200, address });
    expect(visitor.flags).toContain("Path=/api; HttpOnly; SameSite=Strict; Secure");
    expect(await visitor.send("session")).toEqual({ status: 200, address });
    expect(await visitor.send("sign-out", {})).toEqual({ status: 200 });
    expect(await visitor.send("session")).toEqual({ status: 200, address: null });
    expect(visitor.cookies.size).toBe(0);
  });

  it("asks Kisinode about its accounts, whose signatures are long", async () => {
    const { nonce } = await visitor.send("nonce");
    const { address } = key;
    const message = createSignInMessage({
      account: `eip155:5474:${address}`,
      domain,
      uri: origin,
      nonce,
      issuedAt: new Date().toISOString(),
    });
    const signature = `0x${"ab".repeat(2_420)}${key.publicKey}`;
    const fetch = vi.fn(async (_url: string, init: RequestInit) => {
      const isCount = String(init.body).includes("eth_getTransactionCount");
      return Response.json({ result: isCount ? "0x0" : `0x${"1".padStart(64, "0")}` });
    });
    vi.stubGlobal("fetch", fetch);
    const answer = await visitor.send("sign-in", { message, signature });
    expect(answer).toMatchObject({ status: 200 });
    expect(answer.address.toLowerCase()).toBe(address);
    expect(fetch.mock.lastCall?.[0]).toBe("https://rpc.kevincode.space");
  });

  it("takes a nonce once, and only from whom it gave it to", async () => {
    const proof = await visitor.sign();
    const stranger = new Visitor();
    const refusal = { status: 401, error: "wrong_nonce" };
    expect(await stranger.send("sign-in", proof)).toEqual(refusal);
    await stranger.send("nonce");
    expect(await stranger.send("sign-in", proof)).toEqual(refusal);
    expect((await visitor.send("sign-in", proof)).status).toBe(200);
    expect(await visitor.send("sign-in", proof)).toEqual(refusal);
  });

  it("refuses the proof of another website, and one that is not a proof", async () => {
    const proof = await visitor.sign("evil.example");
    expect(await visitor.send("sign-in", proof)).toMatchObject({ error: "wrong_domain" });
    const { message } = await visitor.sign();
    const signature = `0x${"11".repeat(65)}`;
    expect(await visitor.send("sign-in", { message, signature })).toMatchObject({ status: 401 });
    for (const body of [{}, { message }, { message: 1, signature }, { message: "x".repeat(1e5) }]) {
      expect(await visitor.send("sign-in", body)).toMatchObject({ status: 400 });
    }
    expect((await visitor.send("session")).address).toBeNull();
  });

  it("refuses requests from other websites", async () => {
    const proof = await visitor.sign();
    for (const headers of [{ origin: "https://evil.example" }, { origin: "null" }, {}]) {
      expect((await visitor.send("sign-in", proof, headers)).status).toBe(403);
    }
    expect((await visitor.send("sign-in", proof)).status).toBe(200);
  });

  it("trusts no cookie that it did not make, and none for something else", async () => {
    const forged = (value: string) => {
      visitor.cookies.set("jabat-session", value);
      return visitor.send("session");
    };
    const later = Date.now() + 1e6;
    await visitor.send("nonce");
    for (const value of [
      owner.address,
      `${owner.address}.${later}`,
      `${owner.address}.${later}.`,
      `${owner.address}.${later}.${"00".repeat(32)}`,
      visitor.cookies.get("jabat-nonce") ?? "",
    ]) {
      expect(await forged(value)).toEqual({ status: 200, address: null });
    }
    await visitor.send("sign-in", await visitor.sign());
    const [address, expiresAt, signature] = visitor.cookies.get("jabat-session")?.split(".") ?? [];
    expect((await forged(`${address}.${expiresAt}.${signature}`)).address).toBe(owner.address);
    expect((await forged(`${address}.${later * 2}.${signature}`)).address).toBeNull();
  });

  it("forgets everyone after a day", async () => {
    await visitor.send("sign-in", await visitor.sign());
    vi.useFakeTimers({ now: Date.now() + 23 * 60 * 60_000, toFake: ["Date"] });
    expect((await visitor.send("session")).address).toBe(owner.address);
    vi.setSystemTime(Date.now() + 2 * 60 * 60_000);
    expect((await visitor.send("session")).address).toBeNull();
  });

  it("knows nothing else, and does not start with a weak secret", async () => {
    expect((await visitor.send("nothing")).status).toBe(404);
    expect((await visitor.send("nothing", {})).status).toBe(404);
    expect(() => createServer({ domain, secret: "" })).toThrow("32 characters");
    expect(() => createServer({ domain, secret: "short" })).toThrow("32 characters");
  });
});
