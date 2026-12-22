import type { Vault } from "./vault.ts";

/** Keeps encrypted vaults in the user's own cloud account. */
export interface CloudBackup {
  /** The name of the service, for the user. */
  readonly name: string;
  /**
   * Asks the user for access, in a window. Call it from a click, or the browser blocks the window.
   * After that, {@link load} and {@link save} need no window for a while.
   */
  connect(): Promise<void>;
  /** Returns the vaults in the account. */
  load(): Promise<Vault[]>;
  /**
   * Stores the vault, next to the user's other vaults. Returns it with the changes that other
   * devices made. Resolves only when the service has it.
   */
  save(vault: Vault): Promise<Vault>;
}
