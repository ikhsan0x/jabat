import { parseVault, type Vault } from "@jabat/passkey";

/** What this browser knows about the wallet. Nothing in here is secret without the passkey. */
export interface DeviceRecord {
  readonly vault: Vault;
  readonly address: string;
  /** Whether the cloud has the vault as it is now. */
  readonly isInCloud: boolean;
  /** Whether the user says that they wrote down the recovery phrase. */
  readonly hasPhrase: boolean;
}

const KEY = "jabat-passkey-wallet";

/** Whether the password manager alone brings the wallet back on the user's other devices. */
export function isInPasskey({ vault }: DeviceRecord): boolean {
  const { hostname } = location;
  return vault.passkeys.some(
    ({ canRestore, isSynced, rpId }) => canRestore && isSynced && rpId === hostname,
  );
}

export function isBackedUp(record: DeviceRecord): boolean {
  return record.isInCloud || record.hasPhrase || isInPasskey(record);
}

export function readRecord(): DeviceRecord | null {
  try {
    const record = JSON.parse(localStorage.getItem(KEY) ?? "null") as DeviceRecord | null;
    return record && { ...record, vault: parseVault(JSON.stringify(record.vault)) };
  } catch {
    return null;
  }
}

export function writeRecord(record: DeviceRecord | null): void {
  if (record) localStorage.setItem(KEY, JSON.stringify(record));
  else localStorage.removeItem(KEY);
}
