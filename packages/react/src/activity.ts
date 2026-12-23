import {
  type Call,
  type CallsOutcome,
  getCallsStatus,
  parseCallsId,
  type Session,
  type WalletRequest,
} from "@jabat/core";
import { isRecord } from "@jabat/core/protocol";
import { formatAmount, type Network } from "./networks/network.ts";
import { fetchOutcome, fetchReceipt } from "./networks/rpc.ts";
import type { SessionStorage } from "./storage.ts";
import { findToken } from "./tokens/tokens.ts";
import { decodeApproval, decodeTransfer } from "./transfer.ts";

/** A transaction that the wallet sent for this app, or several that belong together. */
export interface Activity {
  /** The hash of the transaction, its signature on Solana, or the id of a batch. */
  readonly id: string;
  /** The hashes of the transactions, as far as they are known. A batch can have several. */
  readonly transactions: readonly string[];
  readonly chainId: string;
  readonly address: string;
  /** What it did, such as `Sent 0.1 ETH`, as far as that is known. */
  readonly title: string;
  /** In milliseconds since 1970. */
  readonly time: number;
  /**
   * Stays `pending` if the network has no RPC URL to ask. A batch of which only some calls happened
   * is `partial`.
   */
  readonly status: CallsOutcome;
}

const KEY = "jabat.activity";
const MAX_ITEMS = 20;
const POLL_MS = 4_000;
/** A transaction that takes longer was dropped, or the network has bigger problems. */
const GIVE_UP_AFTER_MS = 60 * 60_000;

/** Remembers the transactions of this session, and finds out how they end. */
export class ActivityLog {
  readonly #storage: SessionStorage | null;
  readonly #networkOf: (chainId: string) => Network;
  readonly #onChange: () => void;
  readonly #extension: () => Pick<Session, "request"> | null;
  #items: readonly Activity[];
  #timer: ReturnType<typeof setTimeout> | undefined;

  constructor(
    storage: SessionStorage | null,
    networkOf: (chainId: string) => Network,
    onChange: () => void,
    /** The session with an extension, which can be asked about its batches without disturbing anyone. */
    extension: () => Pick<Session, "request"> | null,
  ) {
    this.#storage = storage;
    this.#networkOf = networkOf;
    this.#onChange = onChange;
    this.#extension = extension;
    this.#items = [];
  }

  /** The latest first. */
  get items(): readonly Activity[] {
    return this.#items;
  }

  /** Reads what was stored, and follows what is still open. Returns a function that stops. */
  start(): () => void {
    this.#items = this.#read();
    if (this.#items.length > 0) this.#onChange();
    this.#schedule();
    return () => clearTimeout(this.#timer);
  }

  /** Remembers a request if the wallet sent something for it. */
  record(request: WalletRequest, result: unknown, address: string): void {
    const id = idOf(request, result);
    const isBatch = request.method === "wallet_sendCalls";
    if (id) this.#add(id, request.chainId, address, callsOf(request), isBatch);
  }

  /** Puts the transactions of a batch together, if the wallet took them one by one. */
  combine(id: string, chainId: string, address: string, calls: readonly Call[]): void {
    const parts = parseCallsId(id);
    if (!parts || this.#items.some((item) => item.id === id)) return;
    this.#items = this.#items.filter((item) => !parts.includes(item.id));
    this.#add(id, chainId, address, calls, true);
  }

  #add(
    id: string,
    chainId: string,
    address: string,
    calls: readonly Call[],
    isBatch: boolean,
  ): void {
    const title = describe(calls, this.#networkOf(chainId));
    const parts = isBatch ? (parseCallsId(id) ?? []) : [id];
    const transactions = parts.filter((hash) => hash !== null);
    const time = Date.now();
    const item: Activity = { id, transactions, chainId, address, title, time, status: "pending" };
    this.#write([item, ...this.#items.filter((other) => other.id !== id)].slice(0, MAX_ITEMS));
    this.#schedule();
    void this.#nameToken(id, chainId, calls);
  }

  /** Says which token it was about, and how much, once its name and decimals are known. */
  async #nameToken(id: string, chainId: string, calls: readonly Call[]): Promise<void> {
    const [{ to = "", data = "" } = {}] = calls;
    const transfer = decodeTransfer(data);
    if (!transfer && !decodeApproval(data)) return;
    const token = await findToken(this.#networkOf(chainId), to).catch(() => null);
    if (!token) return;
    const name = transfer
      ? `Sent ${formatAmount(transfer.amount, token.decimals)} ${token.symbol}`
      : `Approved ${token.symbol}`;
    const title = addRest(name, calls);
    this.#write(this.#items.map((item) => (item.id === id ? { ...item, title } : item)));
  }

  clear(): void {
    clearTimeout(this.#timer);
    if (this.#items.length > 0) this.#write([]);
  }

  #schedule(): void {
    clearTimeout(this.#timer);
    if (this.#open().length === 0) return;
    this.#timer = setTimeout(() => void this.#poll(), POLL_MS);
  }

  #open(): readonly Activity[] {
    return this.#items.filter(
      ({ id, status, chainId, time, transactions }) =>
        status === "pending" &&
        // Only the wallet knows what became of a batch whose id it made up.
        (transactions.includes(id) || parseCallsId(id)
          ? this.#networkOf(chainId).rpcUrl !== null
          : this.#extension() !== null) &&
        Date.now() - time < GIVE_UP_AFTER_MS,
    );
  }

  async #poll(): Promise<void> {
    const changes = new Map<string, Partial<Activity>>();
    await Promise.all(
      this.#open().map(async (item) => {
        // A network that does not answer is asked again later.
        const change = await this.#ask(item).catch(() => null);
        if (change) changes.set(item.id, change);
      }),
    );
    if (changes.size > 0) {
      this.#write(this.#items.map((item) => ({ ...item, ...changes.get(item.id) })));
    }
    this.#schedule();
  }

  /** Returns how it went, or `null` while it is not over. */
  async #ask({ id, chainId, transactions }: Activity): Promise<Partial<Activity> | null> {
    const network = this.#networkOf(chainId);
    if (transactions.includes(id)) {
      const status = await fetchOutcome(network, id);
      return status && { status };
    }
    const session = this.#extension() ?? { request: () => Promise.reject(new Error("Not asked")) };
    const { outcome, transactions: known } = await getCallsStatus(session, {
      chainId,
      id,
      fetchReceipt: (hash) => fetchReceipt(network, hash),
    });
    return outcome === "pending" ? null : { status: outcome, transactions: known };
  }

  #read(): readonly Activity[] {
    try {
      const items: unknown = JSON.parse(this.#storage?.getItem(KEY) ?? "[]");
      return Array.isArray(items) ? items.filter(isActivity) : [];
    } catch {
      return [];
    }
  }

  #write(items: readonly Activity[]): void {
    this.#items = items;
    try {
      if (items.length > 0) this.#storage?.setItem(KEY, JSON.stringify(items));
      else this.#storage?.removeItem(KEY);
    } catch {
      // The list still works, but will not survive a reload.
    }
    this.#onChange();
  }
}

function isActivity(value: unknown): value is Activity {
  if (!isRecord(value)) return false;
  const { id, transactions, chainId, address, title, time, status } = value;
  const isText = (item: unknown): boolean => typeof item === "string";
  return (
    [id, chainId, address, title].every(isText) &&
    Array.isArray(transactions) &&
    transactions.every(isText) &&
    typeof time === "number" &&
    ["pending", "confirmed", "partial", "failed"].includes(String(status))
  );
}

/** Returns the id of what was sent, or `null` if the request did not send anything. */
function idOf({ method }: WalletRequest, result: unknown): string | null {
  switch (method) {
    case "eth_sendTransaction":
    case "eth_sendRawTransaction":
      return typeof result === "string" && /^0x[0-9a-f]{64}$/i.test(result) ? result : null;
    case "wallet_sendCalls": {
      const id = isRecord(result) ? result.id : result;
      return typeof id === "string" ? id : null;
    }
    case "solana_signAndSendTransaction":
      return isRecord(result) && typeof result.signature === "string" ? result.signature : null;
    default:
      return null;
  }
}

/** Returns what an Ethereum request wants to do, step by step, as far as that can be read. */
function callsOf({ method, params }: WalletRequest): readonly Call[] {
  const [first] = Array.isArray(params) ? params : [];
  if (!isRecord(first)) return [];
  const steps = method === "wallet_sendCalls" ? first.calls : [first];
  if (method !== "eth_sendTransaction" && method !== "wallet_sendCalls") return [];
  return (Array.isArray(steps) ? steps : []).filter(isRecord).map(readCall);
}

function readCall({ to, value, data, input }: Record<string, unknown>): Call {
  const bytes = data ?? input;
  let amount = 0n;
  try {
    amount = BigInt(String(value ?? 0));
  } catch {
    // The wallet knew better what to make of it.
  }
  return {
    value: amount,
    ...(typeof to === "string" && { to }),
    ...(typeof bytes === "string" && { data: bytes }),
  };
}

function describe(calls: readonly Call[], { symbol, decimals }: Network): string {
  const [first] = calls;
  if (!first) return "Transaction";
  const { value = 0n, data = "0x" } = first;
  const isCall = data.length > 2;
  return addRest(
    isCall ? "Contract call" : `Sent ${formatAmount(value, decimals)} ${symbol}`.trim(),
    calls,
  );
}

function addRest(title: string, calls: readonly Call[]): string {
  return calls.length > 1 ? `${title} and ${calls.length - 1} more` : title;
}
