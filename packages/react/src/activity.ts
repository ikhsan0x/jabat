import type { WalletRequest } from "@jabat/core";
import { isRecord } from "@jabat/core/protocol";
import { formatAmount, type Network } from "./networks/network.ts";
import { fetchOutcome } from "./networks/rpc.ts";
import type { SessionStorage } from "./storage.ts";
import { findToken } from "./tokens/tokens.ts";
import { decodeTransfer } from "./transfer.ts";

/** A transaction that the wallet sent for this app. */
export interface Activity {
  /** The hash of the transaction, or its signature on Solana. */
  readonly id: string;
  readonly chainId: string;
  readonly address: string;
  /** What it did, such as `Sent 0.1 ETH`, as far as that is known. */
  readonly title: string;
  /** In milliseconds since 1970. */
  readonly time: number;
  /** Stays `pending` if the network has no RPC URL to ask. */
  readonly status: "pending" | "confirmed" | "failed";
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
  #items: readonly Activity[];
  #timer: ReturnType<typeof setTimeout> | undefined;

  constructor(
    storage: SessionStorage | null,
    networkOf: (chainId: string) => Network,
    onChange: () => void,
  ) {
    this.#storage = storage;
    this.#networkOf = networkOf;
    this.#onChange = onChange;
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

  /** Remembers a request if the wallet sent a transaction for it. */
  record(request: WalletRequest, result: unknown, address: string): void {
    const id = transactionOf(request, result);
    if (!id) return;
    const { chainId } = request;
    const title = describe(request, this.#networkOf(chainId));
    const item: Activity = { id, chainId, address, title, time: Date.now(), status: "pending" };
    this.#write([item, ...this.#items.filter((other) => other.id !== id)].slice(0, MAX_ITEMS));
    this.#schedule();
    void this.#nameToken(id, request);
  }

  /** Says how much was sent of which token, once its name and decimals are known. */
  async #nameToken(id: string, { chainId, params }: WalletRequest): Promise<void> {
    const transaction: unknown = Array.isArray(params) ? params[0] : null;
    if (!isRecord(transaction)) return;
    const { to, data, input } = transaction;
    const transfer = decodeTransfer(String(data ?? input ?? ""));
    if (!transfer) return;
    const token = await findToken(this.#networkOf(chainId), String(to)).catch(() => null);
    if (!token) return;
    const title = `Sent ${formatAmount(transfer.amount, token.decimals)} ${token.symbol}`;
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
      ({ status, chainId, time }) =>
        status === "pending" &&
        this.#networkOf(chainId).rpcUrl !== null &&
        Date.now() - time < GIVE_UP_AFTER_MS,
    );
  }

  async #poll(): Promise<void> {
    const outcomes = new Map<string, Activity["status"]>();
    await Promise.all(
      this.#open().map(async ({ id, chainId }) => {
        // A network that does not answer is asked again later.
        const outcome = await fetchOutcome(this.#networkOf(chainId), id).catch(() => null);
        if (outcome) outcomes.set(id, outcome);
      }),
    );
    if (outcomes.size > 0) {
      this.#write(
        this.#items.map((item) => ({ ...item, status: outcomes.get(item.id) ?? item.status })),
      );
    }
    this.#schedule();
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
  const { id, chainId, address, title, time, status } = value;
  return (
    [id, chainId, address, title].every((text) => typeof text === "string") &&
    typeof time === "number" &&
    (status === "pending" || status === "confirmed" || status === "failed")
  );
}

/** Returns the id of the transaction, or `null` if the request did not send one. */
function transactionOf({ method }: WalletRequest, result: unknown): string | null {
  if (method === "eth_sendTransaction" || method === "eth_sendRawTransaction") {
    return typeof result === "string" && /^0x[0-9a-f]{64}$/i.test(result) ? result : null;
  }
  if (method === "solana_signAndSendTransaction" && isRecord(result)) {
    return typeof result.signature === "string" ? result.signature : null;
  }
  return null;
}

function describe({ method, params }: WalletRequest, { symbol, decimals }: Network): string {
  const transaction: unknown = Array.isArray(params) ? params[0] : null;
  if (method !== "eth_sendTransaction" || !isRecord(transaction)) return "Transaction";
  const { value, data, input } = transaction;
  const isCall = [data, input].some((bytes) => typeof bytes === "string" && bytes.length > 2);
  if (isCall) return "Contract call";
  try {
    const amount = formatAmount(BigInt(typeof value === "string" ? value : 0), decimals);
    return `Sent ${amount} ${symbol}`.trim();
  } catch {
    return "Transaction";
  }
}
