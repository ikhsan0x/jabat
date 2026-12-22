import type { Network } from "./network.ts";

const TIMEOUT_MS = 10_000;

async function call(network: Network, method: string, params: unknown): Promise<unknown> {
  if (!network.rpcUrl) throw new Error(`There is no RPC URL for ${network.name}`);
  const response = await fetch(network.rpcUrl, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const { result, error } = (await response.json()) as {
    result?: unknown;
    error?: { message?: unknown };
  };
  if (error) throw new Error(String(error.message));
  return result;
}

/** Returns the balance in the smallest unit of the network's own currency. */
export async function fetchBalance(network: Network, address: string): Promise<bigint> {
  if (network.chainId.startsWith("solana:")) {
    const { value } = (await call(network, "getBalance", [address])) as { value: number };
    return BigInt(value);
  }
  return BigInt((await call(network, "eth_getBalance", [address, "latest"])) as string);
}

/** Returns how a transaction ended, or `null` while it has not. */
export async function fetchOutcome(
  network: Network,
  hash: string,
): Promise<"confirmed" | "failed" | null> {
  if (network.chainId.startsWith("solana:")) {
    const { value } = (await call(network, "getSignatureStatuses", [[hash]])) as {
      value: readonly ({ err: unknown; confirmationStatus: string } | null)[];
    };
    const [status] = value;
    if (!status || status.confirmationStatus === "processed") return null;
    return status.err ? "failed" : "confirmed";
  }
  const receipt = (await call(network, "eth_getTransactionReceipt", [hash])) as {
    status: string;
  } | null;
  if (!receipt) return null;
  return Number(receipt.status) === 1 ? "confirmed" : "failed";
}

/** Calls a contract without a transaction. Takes the data with `0x`, and returns it without. */
export async function callContract(network: Network, to: string, data: string): Promise<string> {
  const answer = await call(network, "eth_call", [{ to, data }, "latest"]);
  if (typeof answer !== "string") throw new Error("The network gave no answer");
  return answer.slice(2);
}
