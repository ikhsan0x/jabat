import { JabatError, RpcError, RpcErrorCode } from "./errors.ts";
import { isRecord } from "./protocol.ts";
import type { Session } from "./session.ts";

/** One step of a batch, such as a transfer or a call of a contract. */
export interface Call {
  /** An address, or nothing to create a contract. */
  readonly to?: string;
  /** In the smallest unit, such as wei. */
  readonly value?: bigint;
  /** In hex with `0x`. */
  readonly data?: string;
}

/**
 * What a wallet can do beyond the usual, by chain id in hex, as ERC-5792 defines it. For example
 * `{ "0x1": { atomic: { status: "supported" } } }`. The key `0x0` stands for all chains.
 */
export type Capabilities = Readonly<Record<string, Readonly<Record<string, unknown>>>>;

export interface SendCallsOptions {
  /** CAIP-2 id of an `eip155` chain. */
  readonly chainId: string;
  /** The address of the account. */
  readonly from: string;
  readonly calls: readonly Call[];
  /**
   * Whether either all of the calls or none must happen. Rejects with the code 5760, and sends
   * nothing, if the wallet cannot promise that.
   */
  readonly isAtomic?: boolean;
  /**
   * Called after each transaction if the wallet takes them one by one, with its hash. Resolve once it
   * is confirmed if the next one builds on it. If it rejects, the rest is not sent.
   */
  readonly waitBetween?: (hash: string) => Promise<unknown>;
}

/** How a batch went. `partial` means that only some of the calls happened. */
export type CallsOutcome = "pending" | "confirmed" | "partial" | "failed";

export interface CallsStatus {
  readonly outcome: CallsOutcome;
  /** The hashes of the transactions that are known. */
  readonly transactions: readonly string[];
}

export interface GetCallsStatusOptions {
  readonly chainId: string;
  /** What {@link sendCalls} returned. */
  readonly id: string;
  /** Returns the receipt of a transaction, or `null` while there is none. */
  readonly fetchReceipt: (hash: string) => Promise<unknown>;
}

/** Codes of ERC-5792 and of EIP-1193. */
const ATOMICITY_NOT_SUPPORTED = 5760;
const UNSUPPORTED_METHOD = 4200;
const METHOD_NOT_FOUND = -32601;

/** Asking what a wallet can do shows nothing to the user, so it takes no time. */
const CAPABILITIES_TIMEOUT_MS = 5_000;

/**
 * Marks an id that is made of transaction hashes, so that anyone can follow the batch without the
 * wallet. It is the one that viem uses, which makes both understand each other.
 */
const MARK = "5792".repeat(16);
/** Stands for a call that was not sent. */
const NOT_SENT = "0".repeat(64);

/**
 * Returns the id of a batch whose calls became these transactions. Use `null` for each that was not
 * sent. Wallets should use it too: the app can then follow the batch while the wallet is closed.
 */
export function createCallsId(chainId: string, hashes: readonly (string | null)[]): string {
  const words = hashes.map((hash) => hash?.slice(2).toLowerCase() ?? NOT_SENT);
  const chain = BigInt(toReference(chainId)).toString(16).padStart(64, "0");
  return `0x${words.join("")}${chain}${MARK}`;
}

/** Reverses {@link createCallsId}. Returns `null` for an id that the wallet made up. */
export function parseCallsId(id: string): readonly (string | null)[] | null {
  if (!id.endsWith(MARK) || !/^0x(?:[0-9a-f]{64}){3,}$/i.test(id)) return null;
  const words = id.slice(2, -2 * 64).match(/.{64}/g) ?? [];
  return words.map((word) => (word === NOT_SENT ? null : `0x${word}`));
}

/** Asks what the wallet can do on a chain. Shows nothing to the user. */
export async function getCapabilities(
  session: Pick<Session, "request">,
  chainId: string,
  address: string,
): Promise<Readonly<Record<string, unknown>>> {
  const hex = toHex(BigInt(toReference(chainId)));
  try {
    const answer = await session.request(
      { chainId, method: "wallet_getCapabilities", params: [address, [hex]] },
      { timeoutMs: CAPABILITIES_TIMEOUT_MS },
    );
    if (!isRecord(answer)) return {};
    const [everywhere, here] = [answer["0x0"], answer[hex]];
    return { ...(isRecord(everywhere) && everywhere), ...(isRecord(here) && here) };
  } catch {
    // Most wallets do not know the question, so they can do nothing special.
    return {};
  }
}

/**
 * Sends several calls with as few approvals as the wallet allows (ERC-5792), and returns an id for
 * {@link getCallsStatus}.
 *
 * Wallets that know nothing about batches ask the user for one after the other. If the user stops in
 * between, the batch ends there, and its status tells which calls happened. Rejects if nothing was
 * sent at all.
 */
export async function sendCalls(
  session: Pick<Session, "request">,
  options: SendCallsOptions,
): Promise<string> {
  const { chainId, from, calls, isAtomic = false, waitBetween } = options;
  if (calls.length === 0) {
    throw new JabatError("invalid_argument", "calls must not be empty");
  }
  const { atomic } = await getCapabilities(session, chainId, from);
  const status = isRecord(atomic) ? atomic.status : undefined;
  const canPromise = status === "supported" || status === "ready";
  if (isAtomic && !canPromise) {
    throw new RpcError(ATOMICITY_NOT_SUPPORTED, "The wallet cannot promise all calls or none");
  }

  const steps = calls.map(({ to, value, data }) => ({
    ...(to !== undefined && { to }),
    ...(data !== undefined && { data }),
    value: toHex(value ?? 0n),
  }));
  // A wallet that says nothing about `atomic` does not know batches at all.
  if (status !== undefined) {
    const batch = {
      version: "2.0.0",
      chainId: toHex(BigInt(toReference(chainId))),
      from,
      atomicRequired: isAtomic,
      calls: steps,
    };
    try {
      const params = [batch];
      const answer = await session.request({ chainId, method: "wallet_sendCalls", params });
      const id = isRecord(answer) ? answer.id : answer;
      if (typeof id !== "string") {
        throw new RpcError(RpcErrorCode.Internal, "The wallet gave no id for the batch");
      }
      return id;
    } catch (error) {
      const isUnknown =
        error instanceof RpcError &&
        (error.code === UNSUPPORTED_METHOD || error.code === METHOD_NOT_FOUND);
      if (!isUnknown || isAtomic) throw error;
    }
  }
  return sendOneByOne(session, chainId, from, steps, waitBetween);
}

async function sendOneByOne(
  session: Pick<Session, "request">,
  chainId: string,
  from: string,
  steps: readonly object[],
  waitBetween: SendCallsOptions["waitBetween"],
): Promise<string> {
  const hashes: (string | null)[] = steps.map(() => null);
  for (const [index, step] of steps.entries()) {
    try {
      const params = [{ from, ...step }];
      hashes[index] = String(
        await session.request({ chainId, method: "eth_sendTransaction", params }),
      );
      if (index < steps.length - 1) await waitBetween?.(hashes[index] ?? "");
    } catch (error) {
      if (index === 0 && hashes[0] === null) throw error;
      // What was sent cannot be taken back. The rest may depend on what did not happen.
      break;
    }
  }
  return createCallsId(chainId, hashes);
}

/** Returns how a batch is going. */
export async function getCallsStatus(
  session: Pick<Session, "request">,
  options: GetCallsStatusOptions,
): Promise<CallsStatus> {
  const { chainId, id, fetchReceipt } = options;
  const hashes = parseCallsId(id);
  if (hashes) {
    const receipts = await Promise.all(hashes.map((hash) => hash && fetchReceipt(hash)));
    const transactions = hashes.filter((hash) => hash !== null);
    // Nothing was sent for some, and nothing will be.
    const isWaiting = receipts.some((receipt, index) => hashes[index] && !receipt);
    if (isWaiting) return { outcome: "pending", transactions };
    const good = receipts.filter((receipt) => isRecord(receipt) && Number(receipt.status) === 1);
    return { outcome: toOutcome(good.length, hashes.length), transactions };
  }
  const answer = await session.request({ chainId, method: "wallet_getCallsStatus", params: [id] });
  const { status, receipts } = isRecord(answer) ? answer : {};
  const transactions = (Array.isArray(receipts) ? receipts : []).flatMap((receipt) =>
    isRecord(receipt) && typeof receipt.transactionHash === "string" ? receipt.transactionHash : [],
  );
  return { outcome: readStatus(status), transactions };
}

function toOutcome(good: number, all: number): CallsOutcome {
  if (good === all) return "confirmed";
  return good === 0 ? "failed" : "partial";
}

/** Reads the codes of ERC-5792. The two words are from an older version of it. */
function readStatus(status: unknown): CallsOutcome {
  if (status === "CONFIRMED") return "confirmed";
  if (typeof status !== "number" || status < 200) return "pending";
  if (status < 300) return "confirmed";
  return status >= 600 && status < 700 ? "partial" : "failed";
}

function toReference(chainId: string): string {
  const [, reference] = /^eip155:(\d+)$/.exec(chainId) ?? [];
  if (!reference) throw new JabatError("invalid_argument", "Batches need an eip155 chain");
  return reference;
}

function toHex(value: bigint): string {
  return `0x${value.toString(16)}`;
}
