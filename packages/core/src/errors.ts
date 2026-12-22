export type JabatErrorCode =
  | "invalid_uri"
  | "invalid_argument"
  | "protocol_error"
  | "relay_error"
  | "peer_offline"
  | "rejected"
  | "cancelled"
  | "timeout"
  | "disconnected";

/** An error raised by the SDK itself, as opposed to one the wallet returned. */
export class JabatError extends Error {
  override readonly name = "JabatError";
  readonly code: JabatErrorCode;

  constructor(code: JabatErrorCode, message: string, options?: ErrorOptions) {
    super(message, options);
    this.code = code;
  }
}

/** JSON-RPC and EIP-1193 error codes used by the SDK. */
export const RpcErrorCode = {
  UserRejected: 4001,
  Unauthorized: 4100,
  Internal: -32603,
} as const;

/** An error answer to a wallet request. Wallets throw it, apps catch it. */
export class RpcError extends Error {
  override readonly name = "RpcError";
  readonly code: number;

  constructor(code: number, message: string) {
    super(message);
    this.code = code;
  }
}
