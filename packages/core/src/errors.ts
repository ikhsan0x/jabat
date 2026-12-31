export type JabatErrorCode =
  | "invalid_uri"
  | "invalid_argument"
  | "protocol_error"
  | "relay_error"
  | "expired"
  | "rejected"
  | "cancelled"
  | "timeout"
  | "disconnected"
  /** The browser did not let the wallet open its window. Browsers want a click right before. */
  | "blocked";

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
  InvalidParams: -32602,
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

/** Extensions reject with plain objects as often as with real errors. */
export function toRpcError(error: unknown): RpcError {
  if (error instanceof RpcError) return error;
  const { code, message } = (error ?? {}) as { code?: unknown; message?: unknown };
  return new RpcError(
    typeof code === "number" ? code : RpcErrorCode.Internal,
    typeof message === "string" ? message : "Unknown wallet error",
  );
}
