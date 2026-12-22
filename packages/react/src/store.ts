import {
  type AppMetadata,
  type AppSession,
  type ConnectTransport,
  connectExtension,
  createPairing,
  type ExtensionWallet,
  extensionKey,
  type Pairing,
  resumeAppSession,
  type Session,
  watchExtensions,
} from "@jabat/core";
import { ConnectionMemory, type SavedConnection, type SessionStorage } from "./storage.ts";

export interface JabatConfig {
  readonly relayUrl: string;
  readonly metadata: AppMetadata;
  /** CAIP-2 ids of the chains the app asks for, such as `eip155:1`. */
  readonly chains: readonly string[];
  /**
   * Where to remember the connection, so that it survives a reload. Defaults to `localStorage`.
   * Use `null` to forget it with the page.
   *
   * It holds the key of the session: a script that can read it can send requests to the wallet.
   */
  readonly storage?: SessionStorage | null;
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
  readonly wallet: ExtensionWallet | null;
  readonly session: null;
  readonly accounts: readonly [];
  readonly error: null;
}

interface Connected {
  readonly status: "connected";
  readonly uri: null;
  readonly wallet: ExtensionWallet | null;
  readonly session: Session;
  /** CAIP-10 ids of the approved accounts. Follows the user when they switch accounts. */
  readonly accounts: readonly string[];
  readonly error: null;
}

export type ConnectionState = Disconnected | Connecting | Connected;

export type JabatState = ConnectionState & {
  /** Extension wallets found in this browser. */
  readonly wallets: readonly ExtensionWallet[];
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
  /** Whether the app uses this kind of chain. */
  readonly usesEthereum: boolean;
  readonly usesSolana: boolean;
  readonly #memory: ConnectionMemory;
  readonly #listeners = new Set<() => void>();
  #state: JabatState = INITIAL_STATE;
  #pairing: Pairing | null = null;
  /** Identifies the latest attempt. Whatever an older one still does is ignored. */
  #attempt = 0;

  constructor(config: JabatConfig) {
    this.config = config;
    this.#memory = new ConnectionMemory(config.storage);
    this.usesEthereum = config.chains.some((chain) => chain.startsWith("eip155:"));
    this.usesSolana = config.chains.some((chain) => chain.startsWith("solana:"));
  }

  readonly subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };

  readonly getSnapshot = (): JabatState => this.#state;

  /**
   * Restores the last connection, and starts looking for extension wallets.
   *
   * Returns a function that lets go of everything, without ending the session.
   */
  start(): () => void {
    this.#restore();
    const stopWatchingStorage = this.#memory.watch(() => this.#followOtherTab());
    const stopWatchingWallets = watchExtensions(this.config.chains, (wallets) => {
      this.#state = { ...this.#state, wallets };
      this.#notify();
      // The extension to return to may only have announced itself now.
      this.#restore();
    });
    return () => {
      stopWatchingStorage();
      stopWatchingWallets();
      this.#letGo();
    };
  }

  /** Connects to the given extension wallet, or pairs by QR code when there is none. */
  readonly connect = async (wallet: ExtensionWallet | null = null): Promise<void> => {
    this.disconnect();
    const attempt = this.#attempt;
    this.#update({ ...DISCONNECTED, status: "connecting", wallet, error: null });
    try {
      if (wallet) {
        const session = await connectExtension(wallet, this.config);
        this.#adopt(session, wallet, attempt, {
          kind: "extension",
          key: extensionKey(wallet),
        });
      } else {
        const session = await this.#pair(attempt);
        if (session) this.#adoptRelaySession(session, attempt);
      }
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
    void this.#state.session?.disconnect();
    this.#memory.clear();
    this.#letGo();
  };

  /** Gives up on the attempt in progress, but leaves an existing session alone. */
  readonly cancel = (): void => {
    if (this.#state.status !== "connected") this.disconnect();
  };

  async #pair(attempt: number): Promise<AppSession | null> {
    const pairing = await createPairing(this.config);
    if (attempt !== this.#attempt) {
      pairing.cancel();
      return null;
    }
    this.#pairing = pairing;
    this.#update({ ...DISCONNECTED, status: "connecting", uri: pairing.uri, error: null });
    return pairing.approval;
  }

  /** Returns to the remembered connection, if there is one and nothing else is going on. */
  #restore(): void {
    const saved = this.#state.status === "disconnected" ? this.#memory.read() : null;
    if (saved?.kind === "relay") {
      try {
        const { connectTransport } = this.config;
        const session = resumeAppSession(saved.session, connectTransport && { connectTransport });
        this.#adoptRelaySession(session, ++this.#attempt);
      } catch {
        // It has expired, or something else wrote to the storage.
        this.#memory.clear();
      }
    } else if (saved?.kind === "extension") {
      const wallet = this.#state.wallets.find((item) => extensionKey(item) === saved.key);
      if (wallet) void this.#restoreExtension(wallet, saved);
    }
  }

  async #restoreExtension(wallet: ExtensionWallet, saved: SavedConnection): Promise<void> {
    const attempt = ++this.#attempt;
    try {
      const session = await connectExtension(wallet, { ...this.config, silent: true });
      this.#adopt(session, wallet, attempt, saved);
    } catch {
      // The user withdrew the permission, or locked the wallet. They can connect again.
      if (attempt === this.#attempt) this.#memory.clear();
    }
  }

  /** Another tab connected or disconnected. The session is shared, so this tab does the same. */
  #followOtherTab(): void {
    this.#letGo();
    this.#restore();
  }

  #adoptRelaySession(session: AppSession, attempt: number): void {
    this.#adopt(session, null, attempt, { kind: "relay", session: session.save() });
  }

  #adopt(
    session: Session,
    wallet: ExtensionWallet | null,
    attempt: number,
    saved: SavedConnection,
  ): void {
    if (attempt !== this.#attempt) {
      void session.disconnect();
      return;
    }
    this.#pairing = null;
    const update = (accounts: readonly string[]): void => {
      this.#update({ status: "connected", uri: null, wallet, session, accounts, error: null });
    };
    session.onAccountsChange(update);
    session.onDisconnect(() => {
      if (attempt !== this.#attempt) return;
      this.#memory.clear();
      this.#update(DISCONNECTED);
    });
    this.#memory.write(saved);
    update(session.accounts);
  }

  /** Stops whatever is going on in this tab. The session itself goes on. */
  #letGo(): void {
    this.#attempt++;
    this.#pairing?.cancel();
    this.#pairing = null;
    this.#state.session?.close();
    this.#update(DISCONNECTED);
  }

  #update(connection: ConnectionState): void {
    this.#state = { ...connection, wallets: this.#state.wallets };
    this.#notify();
  }

  #notify(): void {
    for (const listener of this.#listeners) listener();
  }
}
