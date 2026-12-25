export type { CloudBackup } from "./cloud.ts";
export { PasskeyError, type PasskeyErrorCode } from "./errors.ts";
export { completeGoogleSignIn, type GoogleDriveOptions, googleDrive } from "./google-drive.ts";
export { fromRecoveryPhrase, newSecret, toRecoveryPhrase } from "./phrase.ts";
export {
  addPasskey,
  createVault,
  hasPasskeyFor,
  mergeVaults,
  moveUrl,
  type NewPasskeyOptions,
  openVault,
  parseVault,
  removePasskey,
  takeMovedVault,
  type Vault,
  type VaultPasskey,
} from "./vault.ts";
export { createWallet, type PasskeyWallet, restoreWallet } from "./wallet.ts";
export { type CreatedPasskey, isPasskeySupported, type PasskeyDescriptor } from "./webauthn.ts";
