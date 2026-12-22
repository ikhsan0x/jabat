import type { RequestOptions, Session, WalletRequest } from "@jabat/core";

/** Called for every request. Returns what to call with the answer, or with nothing if it failed. */
export type RequestObserver = (request: WalletRequest) => (result?: unknown) => void;

/** A session that lets the store follow its requests. */
export class ObservedSession implements Session {
  readonly #session: Session;
  readonly #observe: RequestObserver;

  constructor(session: Session, observe: RequestObserver) {
    this.#session = session;
    this.#observe = observe;
  }

  get accounts(): readonly string[] {
    return this.#session.accounts;
  }

  async request(request: WalletRequest, options?: RequestOptions): Promise<unknown> {
    const finish = this.#observe(request);
    let result: unknown;
    try {
      result = await this.#session.request(request, options);
      return result;
    } finally {
      finish(result);
    }
  }

  onAccountsChange(handler: (accounts: readonly string[]) => void): () => void {
    return this.#session.onAccountsChange(handler);
  }

  onDisconnect(handler: () => void): () => void {
    return this.#session.onDisconnect(handler);
  }

  disconnect(): Promise<void> {
    return this.#session.disconnect();
  }

  close(): void {
    this.#session.close();
  }
}
