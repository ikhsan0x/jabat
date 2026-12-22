import { bytesToHex } from "@noble/hashes/utils.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  addPasskey,
  completeGoogleSignIn,
  createVault,
  googleDrive,
  newSecret,
  type Vault,
} from "../src/index.ts";
import { FakePasswordManager } from "./fake-browser.ts";

const SCOPE = "https://www.googleapis.com/auth/drive.appdata";
const options = { appName: "Test wallet", userName: "0x1234…abcd" };

/** The parts of Google that the wallet uses. */
class FakeGoogle {
  readonly files = new Map<string, { name: string; content: string }>();
  readonly requests: { method: string; url: string; body: string }[] = [];
  token = "token-1";
  grantedScope = SCOPE;
  isBlocked = false;
  /** What the user does in the window. */
  behaviour: "allow" | "deny" | "ignore" = "allow";
  losesUploads = false;
  windows = 0;

  readonly open = (url: URL): object | null => {
    if (this.isBlocked) return null;
    this.windows++;
    const { searchParams } = url;
    expect(url.origin + url.pathname).toBe("https://accounts.google.com/o/oauth2/v2/auth");
    expect(searchParams.get("scope")).toBe(SCOPE);
    expect(searchParams.get("redirect_uri")).toBe("https://wallet.example/wallet");
    if (this.behaviour === "ignore") return {};
    const state = searchParams.get("state") ?? "";
    const answer =
      this.behaviour === "deny"
        ? { state, error: "access_denied" }
        : { state, access_token: this.token, expires_in: "3600", scope: this.grantedScope };
    // Google sends the user back to the wallet, in the same small window.
    setTimeout(() => this.finish(answer));
    return {};
  };

  finish(answer: Record<string, string>): void {
    location.hash = `#${new URLSearchParams(answer)}`;
    expect(completeGoogleSignIn()).toBe(true);
    expect(location.hash).toBe("");
  }

  readonly fetch = async (address: string, init: RequestInit = {}): Promise<Response> => {
    const url = new URL(address);
    const { method = "GET", headers, body } = init;
    this.requests.push({ method, url: address, body: String(body ?? "") });
    const { Authorization } = headers as Record<string, string>;
    if (Authorization !== `Bearer ${this.token}`) return new Response("", { status: 401 });
    const id = url.pathname.split("/files/")[1];
    if (method === "POST") {
      const [, metadata = "", content = ""] = String(body)
        .split(/--[0-9a-f]{32}(?:--)?\r?\n?/)
        .map((part) => part.split("\r\n\r\n")[1]?.trim());
      const { name, parents } = JSON.parse(metadata);
      expect(parents).toEqual(["appDataFolder"]);
      const created = `file-${this.files.size + 1}`;
      this.files.set(created, { name, content: this.losesUploads ? "" : content });
      return Response.json({ id: created });
    }
    const file = this.files.get(id ?? "");
    if (method === "PATCH" && file) {
      file.content = String(body);
      return Response.json({ id });
    }
    if (file) return new Response(file.content);
    expect(url.searchParams.get("spaces")).toBe("appDataFolder");
    return Response.json({ files: [...this.files].map(([id, { name }]) => ({ id, name })) });
  };
}

let google: FakeGoogle;
let vault: Vault;
let secret: Uint8Array;

beforeEach(async () => {
  google = new FakeGoogle();
  new FakePasswordManager().visit("wallet.example");
  vi.stubGlobal("window", { open: google.open, close: vi.fn() });
  vi.stubGlobal("fetch", google.fetch);
  secret = newSecret();
  vault = await createVault(secret, options);
});

afterEach(() => vi.unstubAllGlobals());

const connect = async () => {
  const drive = googleDrive({ clientId: "client" });
  await drive.connect();
  return drive;
};

describe("Google Drive", () => {
  it("keeps the vault, and gives it back on another device", async () => {
    const drive = await connect();
    expect(await drive.load()).toEqual([]);
    expect(await drive.save(vault)).toEqual(vault);
    expect(await (await connect()).load()).toEqual([vault]);
    expect(window.close).toHaveBeenCalledTimes(2);
  });

  it("asks once, and again when the token is too old", async () => {
    const drive = await connect();
    await drive.connect();
    expect(google.windows).toBe(1);
    vi.useFakeTimers({ now: Date.now() + 3_600_000, toFake: ["Date"] });
    await expect(drive.load()).rejects.toMatchObject({ code: "cloud_error" });
    await drive.connect();
    expect(google.windows).toBe(2);
    vi.useRealTimers();
  });

  it("never replaces the backup of another wallet", async () => {
    const drive = await connect();
    const other = await createVault(newSecret(), options);
    await drive.save(vault);
    await drive.save(other);
    expect(await drive.load()).toEqual([vault, other]);
  });

  it("keeps the passkeys that another device added", async () => {
    const drive = await connect();
    await drive.save(vault);
    const add = async () => {
      new FakePasswordManager().visit("wallet.example");
      return addPasskey(vault, secret, options);
    };
    await drive.save(await add());
    const merged = await drive.save(await add());
    expect(merged.passkeys).toHaveLength(3);
    expect(google.files.size).toBe(1);
    expect(await drive.load()).toEqual([merged]);
  });

  it("puts nothing secret into its requests", async () => {
    const drive = await connect();
    await drive.save(vault);
    const sent = google.requests.map(({ url, body }) => url + body).join();
    expect(sent).toContain(vault.id);
    expect(sent).not.toContain(bytesToHex(secret));
  });

  it("does not claim to have a backup that is not there", async () => {
    google.losesUploads = true;
    const drive = await connect();
    await expect(drive.save(vault)).rejects.toMatchObject({ code: "cloud_error" });
  });

  it("skips files that are damaged", async () => {
    const drive = await connect();
    google.files.set("x", { name: "jabat-wallet-x.json", content: "{" });
    google.files.set("y", { name: "settings.json", content: "{}" });
    await drive.save(vault);
    expect(await drive.load()).toEqual([vault]);
  });

  it("explains why it has no access", async () => {
    google.behaviour = "deny";
    await expect(connect()).rejects.toMatchObject({ code: "cloud_denied" });
    google.behaviour = "allow";
    google.grantedScope = "openid";
    await expect(connect()).rejects.toMatchObject({ code: "cloud_denied" });
    google.isBlocked = true;
    await expect(connect()).rejects.toMatchObject({ code: "cloud_error" });
  });

  it("notices when the user withdraws the permission", async () => {
    const drive = await connect();
    google.token = "token-2";
    await expect(drive.load()).rejects.toMatchObject({ code: "cloud_error" });
    await drive.connect();
    expect(await drive.load()).toEqual([]);
  });

  it("accepts only the answer to its own question", async () => {
    google.behaviour = "ignore";
    const drive = googleDrive({ clientId: "client" });
    const first = drive.connect();
    google.finish({ state: "jabat-google.other", access_token: "stolen", scope: SCOPE });
    const outcome = vi.fn();
    first.then(outcome, () => {});
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(outcome).not.toHaveBeenCalled();
    // The user closed the window and clicks again.
    google.behaviour = "allow";
    const second = drive.connect();
    await expect(first).rejects.toMatchObject({ code: "cancelled" });
    await expect(second).resolves.toBeUndefined();
  });

  it("leaves other addresses alone", () => {
    location.hash = "#jabat:something";
    expect(completeGoogleSignIn()).toBe(false);
    expect(location.hash).toBe("#jabat:something");
  });
});
