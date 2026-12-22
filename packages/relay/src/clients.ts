import { isIPv4, isIPv6 } from "node:net";

export interface AddressLimits {
  /** Connections that one address may have open. */
  readonly maxConnections: number;
  /** Connections that one address may open per minute. */
  readonly connectionsPerMinute: number;
  /** Frames that one address may send per second, on average. */
  readonly framesPerSecond: number;
}

/** How many seconds' worth of frames may arrive at once. */
const BURST_SECONDS = 10;

/** Lets through a steady rate, and short bursts above it. */
class Allowance {
  readonly #perSecond: number;
  readonly #most: number;
  #left: number;
  #updatedAt = Date.now();

  constructor(perSecond: number, most: number) {
    this.#perSecond = perSecond;
    this.#most = most;
    this.#left = most;
  }

  take(): boolean {
    this.#refill();
    if (this.#left < 1) return false;
    this.#left--;
    return true;
  }

  get isFull(): boolean {
    this.#refill();
    return this.#left >= this.#most;
  }

  #refill(): void {
    const now = Date.now();
    this.#left = Math.min(
      this.#most,
      this.#left + ((now - this.#updatedAt) / 1000) * this.#perSecond,
    );
    this.#updatedAt = now;
  }
}

interface Address {
  connections: number;
  readonly attempts: Allowance;
  readonly frames: Allowance;
}

/**
 * Counts what each address does.
 *
 * It lives in memory only, and an address is forgotten about a minute after its last connection.
 */
export class Clients {
  readonly #limits: AddressLimits;
  readonly #addresses = new Map<string, Address>();

  constructor(limits: AddressLimits) {
    this.#limits = limits;
  }

  /** Returns whether the address may connect. If so, call {@link disconnect} when it is gone. */
  connect(key: string): boolean {
    const { maxConnections, connectionsPerMinute, framesPerSecond } = this.#limits;
    let address = this.#addresses.get(key);
    if (!address) {
      address = {
        connections: 0,
        attempts: new Allowance(connectionsPerMinute / 60, connectionsPerMinute),
        frames: new Allowance(framesPerSecond, framesPerSecond * BURST_SECONDS),
      };
      this.#addresses.set(key, address);
    }
    if (!address.attempts.take() || address.connections >= maxConnections) return false;
    address.connections++;
    return true;
  }

  disconnect(key: string): void {
    const address = this.#addresses.get(key);
    if (address) address.connections--;
  }

  /** Returns whether the address may send another frame. */
  send(key: string): boolean {
    return this.#addresses.get(key)?.frames.take() ?? false;
  }

  /** Forgets the addresses that have nothing left to count. */
  sweep(): void {
    for (const [key, { connections, attempts, frames }] of this.#addresses) {
      if (connections === 0 && attempts.isFull && frames.isFull) this.#addresses.delete(key);
    }
  }
}

/**
 * Returns what to count an IP address as, or `null` if it is not one.
 *
 * A single customer usually gets a whole /64 of IPv6 addresses, so those count as one.
 */
export function addressKey(value: string | undefined): string | null {
  const address = value?.trim() ?? "";
  if (isIPv4(address)) return address;
  if (!isIPv6(address)) return null;
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(address)?.[1];
  if (mapped) return mapped;
  const [head = "", tail] = address.split("%")[0]?.split("::") ?? [];
  const groups = head === "" ? [] : head.split(":");
  if (tail !== undefined) {
    const rest = tail === "" ? 0 : tail.split(":").length;
    while (groups.length < 8 - rest) groups.push("0");
  }
  while (groups.length < 4) groups.push("0");
  return `${groups
    .slice(0, 4)
    .map((group) => Number.parseInt(group, 16).toString(16))
    .join(":")}::/64`;
}
