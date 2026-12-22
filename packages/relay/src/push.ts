import type { Store } from "./store.ts";

/** How long a connected wallet has to handle a message before it is notified anyway. */
const GRACE_MS = 5_000;
/** One notification wakes the wallet up for all messages, so more would only disturb. */
const PAUSE_MS = 5_000;
const TIMEOUT_MS = 5_000;

/**
 * Tells wallets that a message is waiting, through the push service of the wallet's maker.
 *
 * The request says nothing about the message, the app or the topic. The URL tells the service which
 * device to wake up.
 */
export class PushNotifier {
  readonly #store: Store;
  readonly #hosts: ReadonlySet<string>;
  readonly #recent = new Map<string, number>();

  constructor(store: Store, hosts: readonly string[]) {
    this.#store = store;
    this.#hosts = new Set(hosts.map((host) => host.toLowerCase()));
  }

  /**
   * Whether the relay may send requests to the URL.
   *
   * Only hosts that the operator listed. Otherwise anyone could make the relay call any server,
   * including ones that only the relay can reach.
   */
  isAllowed(url: string): boolean {
    try {
      const { protocol, hostname, port, username, password } = new URL(url);
      const isPlain = port === "" && username === "" && password === "";
      return protocol === "https:" && isPlain && this.#hosts.has(hostname);
    } catch {
      return false;
    }
  }

  /** Notifies the topic's subscriber, unless it turns out to be there. */
  announce(topic: string, id: number, hasListener: boolean): void {
    if (this.#hosts.size === 0) return;
    if (!hasListener) {
      void this.#notify(topic);
      return;
    }
    // A phone that suspended the wallet can look connected for a minute.
    const timer = setTimeout(async () => {
      try {
        if (await this.#store.has(topic, id)) await this.#notify(topic);
      } catch {
        // The store is away. The message is still there when the wallet is opened.
      }
    }, GRACE_MS);
    timer.unref();
  }

  sweep(): void {
    const now = Date.now();
    for (const [url, until] of this.#recent) if (until <= now) this.#recent.delete(url);
  }

  async #notify(topic: string): Promise<void> {
    try {
      const url = await this.#store.getPushUrl(topic);
      // Checked again, because the operator may have removed the host in the meantime.
      if (!url || !this.isAllowed(url)) return;
      if ((this.#recent.get(url) ?? 0) > Date.now()) return;
      this.#recent.set(url, Date.now() + PAUSE_MS);
      await fetch(url, {
        method: "POST",
        redirect: "error",
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch {
      // A notification is a courtesy. The message waits either way.
    }
  }
}
