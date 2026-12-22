export interface WalletRequest {
  /** CAIP-2 id of the chain the request is for. */
  readonly chainId: string;
  /** JSON-RPC method, such as `personal_sign`. */
  readonly method: string;
  readonly params?: unknown;
}

export interface RequestOptions {
  /** How long the user has to answer. Defaults to five minutes. */
  readonly timeoutMs?: number;
}

/** An approved connection to a wallet, as seen by the app, however it was made. */
export interface Session {
  /** CAIP-10 ids of the approved accounts. */
  readonly accounts: readonly string[];
  /**
   * Asks the wallet to do something and resolves with its answer.
   *
   * Rejects with an `RpcError` when the wallet refuses, and with a `JabatError`
   * when the request could not be delivered or answered.
   */
  request(request: WalletRequest, options?: RequestOptions): Promise<unknown>;
  /** Calls the handler when the user switches accounts. Returns a function that removes it. */
  onAccountsChange(handler: (accounts: readonly string[]) => void): () => void;
  /**
   * Calls the handler when the session is over, but not when the network fails for a while.
   * Returns a function that removes it.
   */
  onDisconnect(handler: () => void): () => void;
  /** Ends the session for both sides. */
  disconnect(): Promise<void>;
  /** Lets go of the wallet without ending the session, for example when the page closes. */
  close(): void;
}

export const DEFAULT_REQUEST_TIMEOUT_MS: number = 5 * 60_000;
