import {
  type AppMetadata,
  type ConnectTransport,
  connectInjected,
  createPairing,
  type InjectedWallet,
  type Pairing,
  type Session,
  watchInjectedWallets,
} from "@jabat/core";

export interface JabatConfig {
  readonly relayUrl: string;
  readonly metadata: AppMetadata;
  /** CAIP-2 ids of the chains the app asks for, such as `eip155:1`. */
  readonly chains: readonly string[];
  /** Replaces the WebSocket connection to the relay, for example in tests. */
  readonly connectTransport?: ConnectTransport;
}

interface Disconnected {
  readonly status: "disconnected";
  readonly uri: null;
  readonly wallet: null;
  readonly session: null;
  readonly accounts: readonly [];
  /** Why the last attempt failed, if it did. */
  readonly error: Error | null;
}

interface Connecting {
  readonly status: "connecting";
  /** The pairing URI, once the relay is ready. Always `null` for an extension wallet. */
  readonly uri: string | null;
  /** The extension wallet that is asking the user, or `null` when pairing by QR code. */
  readonly wallet: InjectedWallet | null;
  readonly session: null;
  readonly accounts: readonly [];
  readonly error: null;
}

interface Connected {
  readonly status: "connected";
  readonly uri: null;
  readonly wallet: InjectedWallet | null;
  readonly session: Session;
  /** CAIP-10 ids of the approved accounts. Follows the user when they switch accounts. */
  readonly accounts: readonly string[];
  readonly error: null;
}

export type ConnectionState = Disconnected | Connecting | Connected;

export type JabatState = ConnectionState & {
  /** Extension wallets found in this browser. */
  readonly wallets: readonly InjectedWallet[];
};

const DISCONNECTED: Disconnected = {
  status: "disconnected",
  uri: null,
  wallet: null,
  session: null,
  accounts: [],
  error: null,
};

export const INITIAL_STATE: JabatState = { ...DISCONNECTED, wallets: [] };

/** Holds the connection outside React, so that rendering can never start or repeat it. */
export class JabatStore {
  readonly config: JabatConfig;
  /** Extension wallets speak EIP-1193, so they only help with `eip155` chains. */
  readonly supportsExtensions: boolean;
  readonly #listeners = new Set<() => void>();
  #state: JabatState = INITIAL_STATE;
  #pairing: Pairing | null = null;
  /** Identifies the latest attempt. Whatever an older one still does is ignored. */
  #attempt = 0;

  constructor(config: JabatConfig) {
    this.config = config;
    this.supportsExtensions = config.chains.some((chain) => chain.startsWith("eip155:"));
  }

  readonly subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };

  readonly getSnapshot = (): JabatState => this.#state;

  /** Starts looking for extension wallets. Returns a function that shuts everything down. */
  start(): () => void {
    const stopWatching = this.supportsExtensions
      ? watchInjectedWallets((wallets) => {
          this.#state = { ...this.#state, wallets };
          this.#notify();
        })
      : () => {};
    return () => {
      stopWatching();
      this.disconnect();
    };
  }

  /** Connects to the given extension wallet, or pairs by QR code when there is none. */
  readonly connect = async (wallet: InjectedWallet | null = null): Promise<void> => {
    const attempt = this.#supersede();
    this.#update({ ...DISCONNECTED, status: "connecting", wallet, error: null });
    try {
      const session = wallet
        ? await connectInjected(wallet, this.config)
        : await this.#pair(attempt);
      if (attempt !== this.#attempt) {
        await session?.disconnect();
        return;
      }
      if (session) this.#adopt(session, wallet, attempt);
    } catch (error) {
      if (attempt !== this.#attempt) return;
      this.#pairing = null;
      this.#update({
        ...DISCONNECTED,
        error: error instanceof Error ? error : new Error(String(error)),
      });
    }
  };

  /** Ends the session, or gives up on the attempt in progress. */
  readonly disconnect = (): void => {
    this.#supersede();
    this.#update(DISCONNECTED);
  };

  /** Gives up on the attempt in progress, but leaves an existing session alone. */
  readonly cancel = (): void => {
    if (this.#state.status !== "connected") this.disconnect();
  };

  async #pair(attempt: number): Promise<Session | null> {
    const pairing = await createPairing(this.config);
    if (attempt !== this.#attempt) {
      pairing.cancel();
      return null;
    }
    this.#pairing = pairing;
    this.#update({ ...DISCONNECTED, status: "connecting", uri: pairing.uri, error: null });
    return pairing.approval;
  }

  #adopt(session: Session, wallet: InjectedWallet | null, attempt: number): void {
    this.#pairing = null;
    const update = (accounts: readonly string[]): void => {
      this.#update({ status: "connected", uri: null, wallet, session, accounts, error: null });
    };
    session.onAccountsChange(update);
    session.onDisconnect(() => {
      if (attempt === this.#attempt) this.#update(DISCONNECTED);
    });
    update(session.accounts);
  }

  /** Makes room for a new attempt by ending whatever is going on. */
  #supersede(): number {
    const attempt = ++this.#attempt;
    this.#pairing?.cancel();
    this.#pairing = null;
    void this.#state.session?.disconnect();
    return attempt;
  }

  #update(connection: ConnectionState): void {
    this.#state = { ...connection, wallets: this.#state.wallets };
    this.#notify();
  }

  #notify(): void {
    for (const listener of this.#listeners) listener();
  }
}
