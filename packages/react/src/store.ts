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
import {
  canOpenWindow,
  openWalletWindow,
  type PasskeyWallet,
  type PasskeyWalletPage,
  WindowSession,
} from "./passkey-wallet.ts";
import { ConnectionMemory, type SavedConnection, type SessionStorage } from "./storage.ts";

export interface JabatConfig {
  readonly relayUrl: string;
  readonly metadata: AppMetadata;
  /** CAIP-2 ids of the chains the app asks for, such as `eip155:1`. */
  readonly chains: readonly string[];
  /** A wallet to offer that opens with a fingerprint. Without it, the modal offers none. */
  readonly passkeyWallet?: PasskeyWallet;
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

/**
 * The window of the passkey wallet: `closed` while nothing needs it, `opened` once it was, and
 * `blocked` when the browser wants the user to click first.
 */
export type WalletWindow = "closed" | "opened" | "blocked";

interface Disconnected {
  readonly status: "disconnected";
  readonly uri: null;
  readonly wallet: null;
  readonly passkeyWallet: null;
  readonly walletWindow: "closed";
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
  /** The passkey wallet, if the user chose that one. */
  readonly passkeyWallet: PasskeyWallet | null;
  readonly walletWindow: WalletWindow;
  readonly session: null;
  readonly accounts: readonly [];
  readonly error: null;
}

interface Connected {
  readonly status: "connected";
  readonly uri: null;
  readonly wallet: ExtensionWallet | null;
  readonly passkeyWallet: PasskeyWallet | null;
  readonly walletWindow: WalletWindow;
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
  passkeyWallet: null,
  walletWindow: "closed",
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
  /** How many requests the passkey wallet has not answered yet. */
  #openRequests = 0;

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

  /**
   * Connects to the given extension wallet or to the passkey wallet, or pairs by QR code when there
   * is none.
   */
  readonly connect = async (target: ExtensionWallet | "passkey" | null = null): Promise<void> => {
    this.disconnect();
    const attempt = this.#attempt;
    const wallet = target === "passkey" ? null : target;
    const passkeyWallet = (target === "passkey" && this.config.passkeyWallet) || null;
    this.#update({ ...DISCONNECTED, status: "connecting", wallet, passkeyWallet, error: null });
    try {
      if (wallet) {
        const session = await connectExtension(wallet, this.config);
        this.#adopt(session, wallet, attempt, {
          kind: "extension",
          key: extensionKey(wallet),
        });
      } else {
        const session = await this.#pair(attempt);
        if (session) this.#adoptRelaySession(session, attempt, passkeyWallet);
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

  /**
   * Opens the passkey wallet: for the pairing in progress, for the page that the user asked for, or
   * else for a request. Call it from a click.
   */
  readonly openPasskeyWallet = (page?: PasskeyWalletPage): void => {
    const { passkeyWallet, uri } = this.#state;
    if (!passkeyWallet || (this.#state.status === "connecting" && !uri)) return;
    const isOpen = openWalletWindow(passkeyWallet, page ?? uri ?? "request");
    if (!page) this.#updateWindow(isOpen ? "opened" : "blocked");
  };

  async #pair(attempt: number): Promise<AppSession | null> {
    const pairing = await createPairing(this.config);
    if (attempt !== this.#attempt) {
      pairing.cancel();
      return null;
    }
    this.#pairing = pairing;
    const { passkeyWallet } = this.#state;
    this.#update({
      ...DISCONNECTED,
      status: "connecting",
      uri: pairing.uri,
      passkeyWallet,
      error: null,
    });
    if (canOpenWindow()) this.openPasskeyWallet();
    return pairing.approval;
  }

  /** Returns to the remembered connection, if there is one and nothing else is going on. */
  #restore(): void {
    const saved = this.#state.status === "disconnected" ? this.#memory.read() : null;
    if (saved?.kind === "relay" || saved?.kind === "passkey") {
      try {
        const { connectTransport } = this.config;
        const session = resumeAppSession(saved.session, connectTransport && { connectTransport });
        const passkeyWallet = (saved.kind === "passkey" && this.config.passkeyWallet) || null;
        this.#adoptRelaySession(session, ++this.#attempt, passkeyWallet);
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

  #adoptRelaySession(
    session: AppSession,
    attempt: number,
    passkeyWallet: PasskeyWallet | null,
  ): void {
    const saved = session.save();
    if (passkeyWallet) {
      const connected = new WindowSession(session, () => this.#summonWallet());
      this.#adopt(connected, null, attempt, { kind: "passkey", session: saved }, passkeyWallet);
    } else {
      this.#adopt(session, null, attempt, { kind: "relay", session: saved });
    }
  }

  /** Opens the passkey wallet for a request. Returns a function that says the request is over. */
  #summonWallet(): () => void {
    this.#openRequests++;
    if (canOpenWindow()) this.openPasskeyWallet();
    else this.#updateWindow("blocked");
    return () => {
      this.#openRequests--;
      if (this.#openRequests === 0) this.#updateWindow("closed");
    };
  }

  #updateWindow(walletWindow: WalletWindow): void {
    if (this.#state.status === "disconnected") return;
    this.#update({ ...this.#state, walletWindow });
  }

  #adopt(
    session: Session,
    wallet: ExtensionWallet | null,
    attempt: number,
    saved: SavedConnection,
    passkeyWallet: PasskeyWallet | null = null,
  ): void {
    if (attempt !== this.#attempt) {
      void session.disconnect();
      return;
    }
    this.#pairing = null;
    const update = (accounts: readonly string[]): void => {
      const walletWindow = this.#openRequests > 0 ? this.#state.walletWindow : "closed";
      this.#update({
        status: "connected",
        uri: null,
        wallet,
        passkeyWallet,
        walletWindow,
        session,
        accounts,
        error: null,
      });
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
