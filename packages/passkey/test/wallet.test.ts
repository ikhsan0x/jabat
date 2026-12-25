import { bytesToHex } from "@noble/hashes/utils.js";
import { base64urlnopad } from "@scure/base";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  addPasskey,
  createVault,
  createWallet,
  mergeVaults,
  newSecret,
  openVault,
  parseVault,
  removePasskey,
  restoreWallet,
  type Vault,
} from "../src/index.ts";
import { FakePasswordManager } from "./fake-browser.ts";

const options = { appName: "Test wallet", userName: "25 December" };
let manager: FakePasswordManager;

beforeEach(() => {
  manager = new FakePasswordManager();
  manager.visit("wallet.example");
});

afterEach(() => vi.unstubAllGlobals());

const stored = (vault: Vault): Vault => parseVault(JSON.stringify(vault));

describe("a wallet from a passkey", () => {
  it("comes back on a device that has never seen it", async () => {
    const { vault, secret } = await createWallet(options);
    expect(manager.questions).toBe(2);
    expect(secret).toHaveLength(16);
    expect(vault.passkeys).toMatchObject([{ canRestore: true, isSynced: true }]);

    const restored = await restoreWallet();
    expect(manager.questions).toBe(3);
    expect(restored.secret).toEqual(secret);
    expect(restored.vault.id).toBe(vault.id);
    expect(restored.vault.passkeys).toMatchObject([
      { id: vault.passkeys[0]?.id, canRestore: true, transports: ["internal"] },
    ]);
    // From then on, it opens like any other.
    expect(await openVault(stored(vault))).toEqual(secret);
    expect(await openVault(stored(restored.vault))).toEqual(secret);
  });

  it("is always the same one", async () => {
    // Worked out with the hash functions of Python. If this fails, people would lose their wallets.
    manager.passkeys.push({
      id: "AAAA",
      rpId: "wallet.example",
      userId: base64urlnopad.encode(Uint8Array.from({ length: 64 }, (_, index) => index + 64)),
      key: Uint8Array.from({ length: 32 }, (_, index) => index),
    });
    const { vault, secret } = await restoreWallet();
    expect(bytesToHex(secret)).toBe("21d6011569f88c33108b239c421698c5");
    expect(vault.id).toBe("9afaeef005e286957ee9a18a2481a75c");
  });

  it("is another one for each passkey", async () => {
    const first = await createWallet(options);
    const second = await createWallet(options);
    expect(second.secret).not.toEqual(first.secret);
    expect(second.vault.id).not.toBe(first.vault.id);
    expect(manager.passkeys).toHaveLength(2);
    manager.choice = 1;
    expect((await restoreWallet()).secret).toEqual(second.secret);
  });

  it("does not come from passkeys that need a vault", async () => {
    await createVault(newSecret(), options);
    await expect(restoreWallet()).rejects.toMatchObject({ code: "needs_backup" });
  });

  it("can belong to a domain that several subdomains share", async () => {
    const { secret } = await createWallet({ ...options, rpId: "example" });
    manager.visit("other.example");
    expect((await restoreWallet("example")).secret).toEqual(secret);
    await expect(restoreWallet()).rejects.toMatchObject({ code: "cancelled" });
  });

  it("says when the passkey stays on one device", async () => {
    manager.isSynced = false;
    const { vault } = await createWallet(options);
    expect(vault.passkeys[0]).toMatchObject({ canRestore: true, isSynced: false });
  });

  it("notices that the passkey was synced a moment later", async () => {
    manager.isSynced = false;
    const { create } = navigator.credentials;
    navigator.credentials.create = async (request) => {
      const passkey = await create(request);
      manager.isSynced = true;
      return passkey;
    };
    const { vault } = await createWallet(options);
    expect(vault.passkeys[0]?.isSynced).toBe(true);
  });
});

describe("a wallet is not made, and leaves no passkey behind,", () => {
  const fails = async (code: string): Promise<void> => {
    await expect(createWallet(options)).rejects.toMatchObject({ code });
    expect(manager.passkeys).toEqual([]);
  };

  it("if the user gives up halfway", async () => {
    manager.patience = 1;
    await fails("cancelled");
  });

  it("if the passkey cannot derive keys", async () => {
    manager.canDeriveKeys = false;
    await fails("unsupported");
  });

  it("if the key is obviously broken", async () => {
    const short = Uint8Array.from({ length: 16 }, (_, index) => index);
    for (const output of [new Uint8Array(32), new Uint8Array(32).fill(7), short]) {
      manager.output = output;
      await fails("unsupported");
    }
  });

  it("if nobody was checked", async () => {
    manager.checksUser = false;
    await fails("unsupported");
  });

  it("if the passkey derives something else the second time", async () => {
    manager.isEager = true;
    expect((await createWallet(options)).secret).toHaveLength(16);
    manager.passkeys.length = 0;
    const { create } = navigator.credentials;
    navigator.credentials.create = async (request) => {
      const passkey = await create(request);
      manager.output = Uint8Array.from({ length: 32 }, (_, index) => index);
      return passkey;
    };
    await fails("unsupported");
  });
});

describe("the vault of such a wallet", () => {
  it("takes more passkeys, which cannot restore it alone", async () => {
    const { vault, secret } = await createWallet(options);
    const laptop = new FakePasswordManager();
    laptop.visit("wallet.example");
    const both = stored(await addPasskey(vault, secret, options));
    expect(both.passkeys.map(({ canRestore }) => canRestore)).toEqual([true, false]);
    expect(await openVault(both)).toEqual(secret);
    await expect(restoreWallet()).rejects.toMatchObject({ code: "needs_backup" });
    const left = removePasskey(both, vault.passkeys[0]?.id ?? "");
    expect(left.passkeys.some(({ canRestore }) => canRestore)).toBe(false);
  });

  it("can be merged with the one of another device", async () => {
    const { vault, secret } = await createWallet(options);
    const restored = await restoreWallet();
    for (const merged of [
      mergeVaults(vault, restored.vault),
      mergeVaults(restored.vault, vault),
      // A copy that version 0.1 wrote does not say that the passkey can restore the wallet.
      mergeVaults(vault, { ...vault, passkeys: [withoutLast(vault)] }),
    ]) {
      expect(merged.passkeys).toMatchObject([
        { provider: "Google Password Manager", canRestore: true, isSynced: true },
      ]);
      expect(await openVault(merged)).toEqual(secret);
    }
  });

  it("can come from version 0.1", async () => {
    const vault = await createVault(newSecret(), options);
    const { canRestore: _, ...old } = vault.passkeys[0] ?? {};
    const text = JSON.stringify({ ...vault, passkeys: [old] });
    expect(parseVault(text).passkeys[0]?.canRestore).toBe(false);
    const wrong = JSON.stringify({ ...vault, passkeys: [{ ...old, canRestore: "yes" }] });
    expect(() => parseVault(wrong)).toThrow("not a backup");
  });
});

const withoutLast = (vault: Vault): Vault["passkeys"][number] => {
  const [passkey] = vault.passkeys;
  if (!passkey) throw new Error();
  return { ...passkey, canRestore: false };
};
