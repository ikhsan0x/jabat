import { bytesToHex } from "@noble/hashes/utils.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  addPasskey,
  createVault,
  fromRecoveryPhrase,
  hasPasskeyFor,
  mergeVaults,
  moveUrl,
  newSecret,
  openVault,
  parseVault,
  removePasskey,
  takeMovedVault,
  toRecoveryPhrase,
  type Vault,
} from "../src/index.ts";
import { FakePasswordManager } from "./fake-browser.ts";

const options = { appName: "Test wallet", userName: "0x1234…abcd" };
let manager: FakePasswordManager;
let secret: Uint8Array;

beforeEach(() => {
  manager = new FakePasswordManager();
  manager.visit("wallet.example");
  secret = newSecret();
});

afterEach(() => vi.unstubAllGlobals());

/** What a vault looks like after a trip through some storage. */
const stored = (vault: Vault): Vault => parseVault(JSON.stringify(vault));

describe("a vault", () => {
  it("opens with the passkey it was made with, every time", async () => {
    const vault = stored(await createVault(secret, options));
    expect(manager.questions).toBe(2);
    expect(await openVault(vault)).toEqual(secret);
    expect(await openVault(vault)).toEqual(secret);
    expect(vault.passkeys[0]).toMatchObject({
      rpId: "wallet.example",
      provider: "Google Password Manager",
      isSynced: true,
    });
  });

  it("shows when a passkey stays on one device", async () => {
    manager.isSynced = false;
    const vault = await createVault(secret, options);
    expect(vault.passkeys[0]?.isSynced).toBe(false);
  });

  it("contains nothing of the secret", async () => {
    const text = JSON.stringify(await createVault(secret, options));
    expect(text).not.toContain(bytesToHex(secret));
    for (const word of toRecoveryPhrase(secret).split(" ")) expect(text).not.toContain(` ${word}`);
  });

  it("does not open for another passkey, or when it was changed", async () => {
    const vault = await createVault(secret, options);
    const other = await createVault(newSecret(), options);
    const [mine, theirs] = [vault.passkeys[0], other.passkeys[0]];
    if (!mine || !theirs) throw new Error();
    const mixed = [
      { ...vault, passkeys: [{ ...mine, sealed: theirs.sealed }] },
      { ...vault, passkeys: [{ ...theirs, sealed: mine.sealed }] },
      { ...vault, id: other.id },
      { ...vault, passkeys: [{ ...mine, sealed: mine.sealed.replace(/^../, "00") }] },
      { ...vault, passkeys: [{ ...mine, sealed: "00" }] },
    ];
    for (const wrong of mixed) {
      await expect(openVault(wrong)).rejects.toMatchObject({ code: "invalid_vault" });
    }
    manager.passkeys.length = 0;
    await expect(openVault(vault)).rejects.toMatchObject({ code: "cancelled" });
  });

  it("never replaces the passkey of another wallet", async () => {
    const first = await createVault(secret, options);
    const second = newSecret();
    const other = await createVault(second, options);
    expect(await openVault(first)).toEqual(secret);
    expect(await openVault(other)).toEqual(second);
  });

  it("is not made, and leaves no passkey behind, if the user gives up halfway", async () => {
    manager.patience = 1;
    await expect(createVault(secret, options)).rejects.toMatchObject({ code: "cancelled" });
    expect(manager.passkeys).toEqual([]);
  });

  it("is not made with a passkey that cannot derive keys", async () => {
    manager.canDeriveKeys = false;
    await expect(createVault(secret, options)).rejects.toMatchObject({ code: "unsupported" });
    expect(manager.passkeys).toEqual([]);
  });

  it("is refused when it is malformed", async () => {
    const vault = await createVault(secret, options);
    const [passkey] = vault.passkeys;
    for (const wrong of [
      null,
      [],
      { ...vault, version: 2 },
      { ...vault, id: "../../etc" },
      { ...vault, passkeys: [] },
      { ...vault, passkeys: [{ ...passkey, sealed: "xyz" }] },
      { ...vault, passkeys: [{ ...passkey, id: "a b" }] },
      { ...vault, removed: [1] },
    ]) {
      expect(() => parseVault(JSON.stringify(wrong))).toThrow("not a backup");
    }
    expect(() => parseVault("{")).toThrow("not a backup");
  });
});

describe("several passkeys", () => {
  it("each open the vault, until they are removed", async () => {
    const vault = await createVault(secret, options);
    const phone = manager;
    const laptop = new FakePasswordManager();
    laptop.visit("wallet.example");
    await expect(openVault(vault)).rejects.toMatchObject({ code: "cancelled" });
    const both = await addPasskey(vault, secret, options);
    expect(await openVault(both)).toEqual(secret);
    phone.visit("wallet.example");
    expect(await openVault(both)).toEqual(secret);

    const [first, second] = both.passkeys;
    const one = removePasskey(both, first?.id ?? "");
    await expect(openVault(one)).rejects.toMatchObject({ code: "cancelled" });
    laptop.visit("wallet.example");
    expect(await openVault(one)).toEqual(secret);
    expect(() => removePasskey(one, second?.id ?? "")).toThrow("at least one");
  });

  it("are not added twice to the same device", async () => {
    const vault = await createVault(secret, options);
    await expect(addPasskey(vault, secret, options)).rejects.toMatchObject({
      code: "already_added",
    });
    expect(await openVault(vault)).toEqual(secret);
  });

  it("survive changes on two devices at once", async () => {
    const vault = await createVault(secret, options);
    const add = async () => {
      new FakePasswordManager().visit("wallet.example");
      return addPasskey(vault, secret, options);
    };
    const [left, right] = [await add(), await add()];
    const merged = mergeVaults(left, right);
    expect(merged.passkeys).toHaveLength(3);

    const removed = removePasskey(merged, vault.passkeys[0]?.id ?? "");
    expect(mergeVaults(removed, left).passkeys).toHaveLength(2);
    expect(mergeVaults(left, removed).passkeys).toHaveLength(2);
    expect(() => mergeVaults(vault, { ...vault, id: "00".repeat(16) })).toThrow("different");
  });

  it("are never all gone after a merge", async () => {
    const vault = await createVault(secret, options);
    new FakePasswordManager().visit("wallet.example");
    const both = await addPasskey(vault, secret, options);
    const [first, second] = both.passkeys.map(({ id }) => removePasskey(both, id));
    if (!first || !second) throw new Error();
    expect(mergeVaults(first, second).passkeys).toHaveLength(1);
  });
});

describe("a new domain", () => {
  it("opens the vault with the old passkey, and then with its own", async () => {
    const vault = await createVault(secret, options);
    manager.related.set("wallet.example", ["wallet.new"]);
    manager.visit("wallet.new");
    expect(hasPasskeyFor(vault)).toBe(false);
    const opened = await openVault(vault);
    expect(opened).toEqual(secret);
    const moved = await addPasskey(vault, opened, options);
    expect(hasPasskeyFor(moved)).toBe(true);

    // From here on, the old domain can disappear.
    manager.related.clear();
    expect(await openVault(moved)).toEqual(secret);
    manager.visit("wallet.example");
    expect(await openVault(moved)).toEqual(secret);
  });

  it("is refused if the old one does not list it", async () => {
    const vault = await createVault(secret, options);
    manager.visit("evil.example");
    await expect(openVault(vault)).rejects.toMatchObject({ code: "wrong_domain" });
  });

  it("can get the vault through a link", async () => {
    const vault = await createVault(secret, options);
    const url = new URL(moveUrl(vault, "https://wallet.new/wallet"));
    expect(url.search).toBe("");
    manager.visit("wallet.new", url.hash);
    expect(takeMovedVault()).toEqual(vault);
    expect(location.hash).toBe("");
    expect(takeMovedVault()).toBeNull();
    manager.visit("wallet.new", "#vault=nonsense");
    expect(takeMovedVault()).toBeNull();
    manager.visit("wallet.new", "#jabat:other");
    expect(takeMovedVault()).toBeNull();
    expect(location.hash).toBe("#jabat:other");
  });

  it("can be one that several subdomains share", async () => {
    const vault = await createVault(secret, { ...options, rpId: "example" });
    manager.visit("other.example");
    expect(await openVault(vault)).toEqual(secret);
  });
});

describe("a recovery phrase", () => {
  it("brings back the secret, and works in other wallets", () => {
    const phrase = toRecoveryPhrase(secret);
    expect(phrase.split(" ")).toHaveLength(12);
    expect(fromRecoveryPhrase(`  ${phrase.toUpperCase().replaceAll(" ", "\n ")} `)).toEqual(secret);
    // From the test vectors of BIP-39.
    const known = "legal winner thank year wave sausage worth useful legal winner thank yellow";
    expect(fromRecoveryPhrase(known)).toEqual(new Uint8Array(16).fill(0x7f));
  });

  it("is refused if a word is wrong, without repeating it", () => {
    for (const wrong of [
      "",
      "legal winner",
      `${"legal ".repeat(11)}legal`,
      "secretword ".repeat(12),
    ]) {
      expect(() => fromRecoveryPhrase(wrong)).toThrow(/^This is not a valid recovery phrase$/);
    }
  });
});
