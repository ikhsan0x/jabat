import { type ContractCall, decodeAggregate, encodeAggregate } from "./abi.ts";
import type { Network } from "./network.ts";

const TIMEOUT_MS = 10_000;

/** Multicall3, which is at the same address nearly everywhere. */
const MULTICALL = "0xcA11bde05977b3631167028862bE2a173976CA11";
const MULTICALL_ELSEWHERE: Readonly<Record<string, string>> = {
  "eip155:324": "0xF9cda624FBC7e059355ce98a31693d299FACd963",
  "eip155:2741": "0xAa4De41dba0Ca5dCBb288b7cC6b708F3aaC759E7",
};
/** A network without Multicall3 has to answer each call on its own, so there must not be many. */
const MAX_SINGLE_CALLS = 20;
/** If not even that many calls fit into one, the problem is another one. */
const MIN_BATCH = 50;

/** The network answered, but it does not do what it was asked. */
export class RefusedError extends Error {
  override readonly name = "RefusedError";
}

async function call(network: Network, method: string, params: unknown): Promise<unknown> {
  if (!network.rpcUrl) throw new Error(`There is no RPC URL for ${network.name}`);
  const response = await fetch(network.rpcUrl, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const { result, error } = (await response.json().catch((error: unknown) => {
    if (!(error instanceof SyntaxError)) throw error;
    return { error: { message: `${network.name} answered with status ${response.status}` } };
  })) as { result?: unknown; error?: { message?: unknown } };
  if (error) throw new RefusedError(String(error.message));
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
  const receipt = await fetchReceipt(network, hash);
  if (!receipt) return null;
  return Number(receipt.status) === 1 ? "confirmed" : "failed";
}

/** Returns the receipt of a transaction on Ethereum, or `null` while there is none. */
export async function fetchReceipt(
  network: Network,
  hash: string,
): Promise<{ readonly status: string } | null> {
  return (await call(network, "eth_getTransactionReceipt", [hash])) as { status: string } | null;
}

/** Resolves once a transaction is confirmed. Rejects if it failed, or if that takes too long. */
export async function waitUntilConfirmed(network: Network, hash: string): Promise<void> {
  const deadline = Date.now() + 5 * 60_000;
  while (Date.now() < deadline) {
    const outcome = await fetchOutcome(network, hash).catch(() => null);
    if (outcome === "confirmed") return;
    if (outcome === "failed") break;
    await new Promise((resolve) => setTimeout(resolve, 2_000));
  }
  throw new Error("The transaction was not confirmed");
}

/** Calls a contract without a transaction. Takes the data with `0x`, and returns it without. */
export async function callContract(network: Network, to: string, data: string): Promise<string> {
  const answer = await call(network, "eth_call", [{ to, data }, "latest"]);
  if (typeof answer !== "string") throw new Error("The network gave no answer");
  return answer.slice(2);
}

/**
 * Calls many contracts at once. Returns `null` for each call that failed.
 *
 * It is one request, unless the endpoint finds that too large.
 */
export async function callContracts(
  network: Network,
  calls: readonly ContractCall[],
): Promise<readonly (string | null)[]> {
  if (calls.length === 0) return [];
  if (calls.length === 1) return callOneByOne(network, calls);
  const target = MULTICALL_ELSEWHERE[network.chainId] ?? MULTICALL;
  let answer: string;
  try {
    answer = await callContract(network, target, encodeAggregate(calls));
  } catch (error) {
    if (!(error instanceof RefusedError) || calls.length < 2 * MIN_BATCH) throw error;
    const half = Math.ceil(calls.length / 2);
    const halves = [calls.slice(0, half), calls.slice(half)];
    return (await Promise.all(halves.map((part) => callContracts(network, part)))).flat();
  }
  if (answer !== "") return decodeAggregate(answer, calls.length);
  if (calls.length > MAX_SINGLE_CALLS) throw new Error(`${network.name} has no Multicall3`);
  return callOneByOne(network, calls);
}

function callOneByOne(
  network: Network,
  calls: readonly ContractCall[],
): Promise<readonly (string | null)[]> {
  return Promise.all(
    calls.map(({ to, data }) =>
      callContract(network, to, data).catch((error: unknown) => {
        if (error instanceof RefusedError) return null;
        throw error;
      }),
    ),
  );
}

export interface Transaction {
  readonly from: string;
  readonly to: string;
  /** In hex with `0x`, like the data. */
  readonly value: string;
  readonly data?: string;
}

/** Tries a transaction without sending it, and returns how much gas it takes. */
export async function estimateGas(network: Network, transaction: Transaction): Promise<bigint> {
  return BigInt(String(await call(network, "eth_estimateGas", [transaction])));
}

/** Tries a transaction without sending it, and returns what the contract says. */
export async function simulate(network: Network, transaction: Transaction): Promise<string> {
  return String(await call(network, "eth_call", [transaction, "latest"])).slice(2);
}

/** Whether the account has ever had or sent anything on an Ethereum network. */
export async function isUsed(network: Network, address: string): Promise<boolean> {
  const [balance, count] = await Promise.all([
    fetchBalance(network, address),
    call(network, "eth_getTransactionCount", [address, "latest"]),
  ]);
  return balance > 0n || BigInt(String(count)) > 0n;
}

export async function fetchGasPrice(network: Network): Promise<bigint> {
  return BigInt(String(await call(network, "eth_gasPrice", [])));
}

/** Whether there is a contract at the address. Accounts that only borrow one do not count. */
export async function isContract(network: Network, address: string): Promise<boolean> {
  const code = String(await call(network, "eth_getCode", [address, "latest"]));
  // An account that uses EIP-7702 points to a contract, but still has its own key.
  return code.length > 2 && !/^0xef0100/i.test(code);
}

const SOLANA_TOKEN_PROGRAMS = [
  "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA",
  "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb",
];

/** Returns what an account has of every token on Solana, by mint. */
export async function fetchSolanaTokens(
  network: Network,
  owner: string,
): Promise<ReadonlyMap<string, bigint>> {
  const answers = (await Promise.all(
    SOLANA_TOKEN_PROGRAMS.map((programId) =>
      call(network, "getTokenAccountsByOwner", [
        owner,
        { programId },
        { encoding: "jsonParsed", commitment: "confirmed" },
      ]),
    ),
  )) as {
    value: {
      account: { data: { parsed: { info: { mint: string; tokenAmount: { amount: string } } } } };
    }[];
  }[];
  const total = new Map<string, bigint>();
  for (const { account } of answers.flatMap(({ value }) => value)) {
    const { mint, tokenAmount } = account.data.parsed.info;
    total.set(mint, (total.get(mint) ?? 0n) + BigInt(tokenAmount.amount));
  }
  return total;
}
