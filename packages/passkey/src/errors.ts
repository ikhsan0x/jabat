export type PasskeyErrorCode =
  /** This browser, device or password manager cannot derive keys from passkeys. */
  | "unsupported"
  /** The user closed the window, or took too long. */
  | "cancelled"
  /** The passkeys belong to a domain that does not list this one as related. */
  | "wrong_domain"
  /** The device already has a passkey for this wallet. */
  | "already_added"
  | "invalid_vault"
  /** The passkey opens a wallet, but only together with a copy of its vault. */
  | "needs_backup"
  | "invalid_phrase"
  /** The user did not allow the app to store the backup. */
  | "cloud_denied"
  | "cloud_error";

export class PasskeyError extends Error {
  override readonly name = "PasskeyError";
  readonly code: PasskeyErrorCode;

  constructor(code: PasskeyErrorCode, message: string, options?: ErrorOptions) {
    super(message, options);
    this.code = code;
  }
}
