import { hmac } from "@noble/hashes/hmac.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { concatBytes, hexToBytes, randomBytes, utf8ToBytes } from "@noble/hashes/utils.js";
import { base64urlnopad } from "@scure/base";
import { vi } from "vitest";

interface StoredPasskey {
  readonly id: string;
  readonly rpId: string;
  readonly userId: string;
  readonly key: Uint8Array;
}

const GOOGLE = hexToBytes("ea9b8d664d011d213ce4b6b48cb575d4");

/** A password manager with the rules that matter here. It can be shared by several devices. */
export class FakePasswordManager {
  readonly passkeys: StoredPasskey[] = [];
  /** Domains that list other domains as related. */
  readonly related: Map<string, string[]> = new Map();
  canDeriveKeys = true;
  isSynced = true;
  /** How many questions the user answers before they give up. */
  patience: number = Number.POSITIVE_INFINITY;
  questions = 0;

  /** Makes `navigator.credentials` of a page on the domain use this password manager. */
  visit(domain: string, hash = ""): void {
    vi.stubGlobal("location", {
      hostname: domain,
      origin: `https://${domain}`,
      pathname: "/wallet",
      search: "",
      hash,
    });
    vi.stubGlobal("history", {
      replaceState: () => {
        location.hash = "";
      },
    });
    vi.stubGlobal("PublicKeyCredential", {
      signalUnknownCredential: async ({ credentialId }: { credentialId: string }) => {
        const index = this.passkeys.findIndex(({ id }) => id === credentialId);
        if (index >= 0) this.passkeys.splice(index, 1);
      },
    });
    vi.stubGlobal("navigator", { credentials: { create: this.#create, get: this.#get } });
  }

  readonly #create = async ({ publicKey }: CredentialCreationOptions): Promise<object> => {
    if (!publicKey) throw new TypeError();
    const rpId = publicKey.rp.id ?? location.hostname;
    this.#ask(rpId);
    const excluded = publicKey.excludeCredentials?.map(({ id }) => encode(id)) ?? [];
    if (this.passkeys.some(({ id }) => excluded.includes(id))) fail("InvalidStateError");
    const userId = encode(publicKey.user.id);
    // This is why a wallet must never reuse the user id of another one.
    const old = this.passkeys.findIndex((item) => item.rpId === rpId && item.userId === userId);
    if (old >= 0) this.passkeys.splice(old, 1);
    const id = base64urlnopad.encode(randomBytes(16));
    this.passkeys.push({ id, rpId, userId, key: randomBytes(32) });
    const flags = Uint8Array.of(this.isSynced ? 0x5d : 0x45);
    const data = concatBytes(new Uint8Array(32), flags, new Uint8Array(4), GOOGLE);
    return {
      id,
      response: { getAuthenticatorData: () => data.buffer, getTransports: () => ["internal"] },
      getClientExtensionResults: () => ({ prf: { enabled: this.canDeriveKeys } }),
    };
  };

  readonly #get = async ({ publicKey }: CredentialRequestOptions): Promise<object> => {
    const rpId = publicKey?.rpId ?? location.hostname;
    this.#ask(rpId);
    const allowed = publicKey?.allowCredentials?.map(({ id }) => encode(id)) ?? [];
    const passkey = this.passkeys.find((item) => item.rpId === rpId && allowed.includes(item.id));
    if (!passkey) return fail("NotAllowedError");
    const input = publicKey?.extensions?.prf?.eval?.first as Uint8Array;
    const salt = sha256(concatBytes(utf8ToBytes("WebAuthn PRF\0"), input));
    const first = hmac(sha256, passkey.key, salt).slice().buffer;
    return {
      id: passkey.id,
      getClientExtensionResults: () => (this.canDeriveKeys ? { prf: { results: { first } } } : {}),
    };
  };

  #ask(rpId: string): void {
    const { hostname } = location;
    const isOwn = hostname === rpId || hostname.endsWith(`.${rpId}`);
    if (!isOwn && !this.related.get(rpId)?.includes(hostname)) fail("SecurityError");
    this.questions++;
    if (this.questions > this.patience) fail("NotAllowedError");
  }
}

function fail(name: string): never {
  throw new DOMException("As browsers do", name);
}

function encode(bytes: BufferSource): string {
  return base64urlnopad.encode(new Uint8Array(bytes as Uint8Array<ArrayBuffer>));
}
