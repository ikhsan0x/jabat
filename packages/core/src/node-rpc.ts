import { isRecord } from "./protocol.ts";

const TIMEOUT_MS = 10_000;

/** An error answer of a network, as opposed to a network that did not answer. */
export class NodeError extends Error {
  override readonly name = "NodeError";
  readonly code: number;

  constructor(code: number, message: string) {
    super(message);
    this.code = code;
  }
}

/** Asks an RPC endpoint. Rejects if it does not answer, and with a {@link NodeError} if it refuses. */
export async function askNode(url: string, method: string, params: unknown): Promise<unknown> {
  const response = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const { result, error } = (await response.json()) as { result?: unknown; error?: unknown };
  if (!isRecord(error)) return result;
  throw new NodeError(Number(error.code), String(error.message));
}
