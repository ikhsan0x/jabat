import {
  addPasskey,
  createVault,
  createWallet,
  hasPasskeyFor,
  openVault,
  PasskeyError,
  type PasskeyErrorCode,
  type PasskeyWallet,
  removePasskey,
  restoreWallet,
  type Vault,
} from "@jabat/passkey";
import { useCallback, useRef, useState } from "react";
import type { HDAccount } from "viem/accounts";
import { cloud } from "./cloud.ts";
import { type DeviceRecord, readRecord, writeRecord } from "./device.ts";
import { accountOf } from "./signer.ts";

const APP_NAME = "Jabat demo wallet";

export interface FingerprintWallet {
  readonly record: DeviceRecord | null;
  /** Whether something is going on, such as a question of the browser. */
  readonly isBusy: boolean;
  /** Whether the user has shown since the page was loaded that the wallet is theirs. */
  readonly isUnlocked: boolean;
  /** What went wrong last, for the user. */
  readonly problem: string | null;
  /** Does one thing at a time, and reports what goes wrong. Returns `null` in that case. */
  run<T>(task: () => Promise<T>): Promise<T | null>;
  /** Makes a wallet from a new passkey, which is its backup as well. */
  create(): Promise<void>;
  /** Brings back a wallet that was made like that, also on another device. */
  restore(): Promise<void>;
  /** Protects a wallet that exists already with a new passkey. */
  protect(secret: Uint8Array): Promise<void>;
  /** Takes over a vault from somewhere else. Adds a passkey if it has none for this domain. */
  adopt(vault: Vault, secret: Uint8Array, options: { readonly isInCloud: boolean }): Promise<void>;
  /** Asks for the fingerprint, and lends the secret to the task. */
  unlock<T>(task: (secret: Uint8Array, account: HDAccount) => T | Promise<T>): Promise<T>;
  addPasskey(): Promise<void>;
  removePasskey(id: string): Promise<void>;
  saveToCloud(): Promise<void>;
  confirmPhrase(): void;
  forget(): void;
}

export function useFingerprintWallet(): FingerprintWallet {
  const [record, setRecord] = useState(readRecord);
  const [isBusy, setIsBusy] = useState(false);
  const [isUnlocked, setIsUnlocked] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const latest = useRef(record);

  const update = useCallback((next: DeviceRecord | null): void => {
    latest.current = next;
    writeRecord(next);
    setRecord(next);
  }, []);

  const current = (): DeviceRecord => {
    if (!latest.current) throw new Error("There is no wallet on this device");
    return latest.current;
  };

  const run = async <T>(task: () => Promise<T>): Promise<T | null> => {
    setIsBusy(true);
    setProblem(null);
    try {
      return await task();
    } catch (error) {
      setProblem(explain(error));
      return null;
    } finally {
      setIsBusy(false);
    }
  };

  const saveToCloud = async (): Promise<void> => {
    await cloud.connect();
    const vault = await cloud.save(current().vault);
    update({ ...current(), vault, isInCloud: true });
  };

  /** Stores a vault that changed, and brings the copy in the cloud up to date if there is one. */
  const change = async (vault: Vault): Promise<void> => {
    const { isInCloud } = current();
    update({ ...current(), vault, isInCloud: false });
    if (isInCloud) await saveToCloud();
  };

  const unlock: FingerprintWallet["unlock"] = async (task) => {
    const secret = await openVault(current().vault);
    setIsUnlocked(true);
    try {
      return await task(secret, accountOf(secret));
    } finally {
      secret.fill(0);
    }
  };

  const nameFor = (address: string) => ({
    appName: APP_NAME,
    userName: `Test wallet ${shorten(address)}`,
  });

  const keep = ({ vault, secret }: PasskeyWallet): void => {
    const { address } = accountOf(secret);
    secret.fill(0);
    update({ vault, address, isInCloud: false, hasPhrase: false });
    setIsUnlocked(true);
  };

  return {
    record,
    isBusy,
    isUnlocked,
    problem,
    run,
    unlock,
    saveToCloud,
    create: async () => {
      // The wallet has no address before the passkey is there, so its name is the date.
      const date = new Date().toLocaleString([], { dateStyle: "medium", timeStyle: "short" });
      keep(await createWallet({ appName: APP_NAME, userName: `Test wallet, ${date}` }));
    },
    restore: async () => keep(await restoreWallet()),
    protect: async (secret) => {
      const { address } = accountOf(secret);
      keep({ vault: await createVault(secret, nameFor(address)), secret });
    },
    adopt: async (vault, secret, { isInCloud }) => {
      const { address } = accountOf(secret);
      const isMoving = !hasPasskeyFor(vault);
      const own = isMoving ? await addPasskey(vault, secret, nameFor(address)) : vault;
      update({ vault: own, address, isInCloud: isInCloud && !isMoving, hasPhrase: false });
      setIsUnlocked(true);
      if (isInCloud && isMoving) await saveToCloud();
    },
    addPasskey: () =>
      unlock(async (secret, { address }) =>
        change(await addPasskey(current().vault, secret, nameFor(address))),
      ),
    removePasskey: (id) => change(removePasskey(current().vault, id)),
    confirmPhrase: () => update({ ...current(), hasPhrase: true }),
    forget: () => update(null),
  };
}

export function shorten(address: string): string {
  return `${address.slice(0, 6)}…${address.slice(-4)}`;
}

const EXPLANATIONS: Readonly<Record<PasskeyErrorCode, string>> = {
  cancelled: "Your fingerprint was not used. Try again when you are ready.",
  unsupported:
    "This device or password manager cannot do that. Try Google Password Manager, Apple Passwords, or a newer version of your system.",
  wrong_domain: "Your passkey belongs to another address, and this browser cannot use it here.",
  already_added: "This device has a passkey for the wallet already.",
  invalid_vault: "This backup does not belong to the passkey.",
  needs_backup: `This passkey was added to a wallet later, so it also needs the copy in ${cloud.name}. Choose “Other ways”.`,
  invalid_phrase: "This is not a valid recovery phrase. Check the spelling and the order.",
  cloud_denied: `The wallet needs access to ${cloud.name} to keep a backup there.`,
  cloud_error: `${cloud.name} could not be reached. Your wallet is safe on this device.`,
};

export function explain(error: unknown): string {
  if (error instanceof PasskeyError) return EXPLANATIONS[error.code];
  return error instanceof Error ? error.message : String(error);
}
