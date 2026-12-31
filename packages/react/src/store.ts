import {
  type AppMetadata,
  type AppSession,
  type Call,
  type ConnectTransport,
  connectExtension,
  createPairing,
  type ExtensionWallet,
  extensionKey,
  JabatError,
  KISINODE_CHAIN_ID,
  type Pairing,
  resumeAppSession,
  type Session,
  type SignInProof,
  sendCalls,
  watchExtensions,
} from "@jabat/core";
import { type Activity, ActivityLog } from "./activity.ts";
import { currentChain, switchChain, watchChain } from "./extension-chain.ts";
import { EthereumReader } from "./networks/ethereum.ts";
import { describeNetwork, type Network, type NetworkConfig } from "./networks/network.ts";
import { waitUntilConfirmed } from "./networks/rpc.ts";
import { ObservedSession } from "./observed-session.ts";
import {
  canOpenWindow,
  openWalletWindow,
  type PasskeyWallet,
  type PasskeyWalletPage,
} from "./passkey-wallet.ts";
import { parseAccount, type Selection, select } from "./selection.ts";
import { NO_SIGN_IN, type SignInConfig, type SignInState, SignInTracker } from "./sign-in.ts";
import {
  ConnectionMemory,
  defaultStorage,
  type SavedConnection,
  type SessionStorage,
} from "./storage.ts";
import { type ThemeConfig, ThemeSetting } from "./theme.ts";
import type { Holding } from "./tokens/tokens.ts";

export interface JabatConfig {
  readonly relayUrl: string;
  readonly metadata: AppMetadata;
  /** CAIP-2 ids of the chains the app asks for, such as `eip155:1`. */
  readonly chains: readonly string[];
  /**
   * What the user sees of the networks, by CAIP-2 id. Jabat knows the names of the popular ones.
   *
   * Give each an `rpcUrl` to show the balance and to follow transactions. With the one of Ethereum,
   * `eip155:1`, Jabat also shows ENS names and values in dollars, even if the app does not use
   * Ethereum itself. The endpoints then see the user's address.
   */
  readonly networks?: Readonly<Record<string, NetworkConfig>>;
  /**
   * Has the user prove to your server that the account is theirs, right after connecting. Wallets
   * that support it do both in one step.
   */
  readonly signIn?: SignInConfig;
  /** Turns off what the app has better for itself. */
  readonly features?: {
    /** Whether the account window can send tokens. Defaults to `true`. */
    readonly send?: boolean;
  };
  /** What the windows look like, and what the user can make of that. */
  readonly theme?: ThemeConfig;
  /** A wallet to offer that opens with a fingerprint. Without it, the modal offers none. */
  readonly passkeyWallet?: PasskeyWallet;
  /**
   * Where to remember the connection and the theme, so that they survive a reload. Defaults to
   * `localStorage`. Use `null` to forget them with the page.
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
  readonly chainId: null;
  readonly address: null;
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
  readonly chainId: null;
  readonly address: null;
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
  /** CAIP-2 id of the network in use. Follows the user, also when they switch in an extension. */
  readonly chainId: string;
  /** The account in use on that network. */
  readonly address: string;
  readonly error: null;
}

export type ConnectionState = Disconnected | Connecting | Connected;

export type JabatState = ConnectionState &
  SignInState & {
    /** Extension wallets found in this browser, and the wallet of Kisinode if the app uses it. */
    readonly wallets: readonly ExtensionWallet[];
    /** Transactions that the wallet sent for this app, the latest first. */
    readonly activity: readonly Activity[];
  };

const DISCONNECTED: Disconnected = {
  status: "disconnected",
  uri: null,
  wallet: null,
  passkeyWallet: null,
  walletWindow: "closed",
  session: null,
  accounts: [],
  chainId: null,
  address: null,
  error: null,
};

export const INITIAL_STATE: JabatState = {
  ...DISCONNECTED,
  ...NO_SIGN_IN,
  wallets: [],
  activity: [],
};

/** Whether the user is connected, but of no use to the app until they sign in. */
export function mustSignIn({ signInStatus }: JabatState, { signIn }: JabatConfig): boolean {
  const isAsked = signInStatus === "signed-out" || signInStatus === "signing-in";
  return isAsked && signIn?.isRequired !== false;
}

/** How a session came about. */
interface Origin {
  /** Whether the user has just connected. If not, it is from an earlier visit. */
  readonly isNew: boolean;
  /** What the wallet signed along with the connection. */
  readonly proof?: SignInProof | null;
}

/** Holds the connection outside React, so that rendering can never start or repeat it. */
export class JabatStore {
  readonly config: JabatConfig;
  /** Knows names and prices, whatever network is in use. */
  readonly ethereum: EthereumReader;
  /** Whether the app uses a network that extensions for Ethereum can use, which leaves out Kisinode. */
  readonly usesEthereum: boolean;
  /** Whether the app uses Solana. */
  readonly usesSolana: boolean;
  /** What accounts had of the tokens when that was last asked, by CAIP-10 id. */
  readonly holdings: Map<string, readonly Holding[]> = new Map();
  /** The look of the windows. Not a part of the state, because it is of no use to the app. */
  readonly theme: ThemeSetting;
  readonly #memory: ConnectionMemory;
  readonly #activity: ActivityLog;
  readonly #signIn: SignInTracker;
  readonly #networks = new Map<string, Network>();
  readonly #listeners = new Set<() => void>();
  #state: JabatState = INITIAL_STATE;
  #pairing: Pairing | null = null;
  /** The session with an extension, without the one around it that follows the requests. */
  #extension: Session | null = null;
  /** Identifies the latest attempt. Whatever an older one still does is ignored. */
  #attempt = 0;
  /** How many requests the passkey wallet has not answered yet. */
  #openRequests = 0;
  #stopFollowing: () => void = () => {};

  constructor(config: JabatConfig) {
    this.config = config;
    const storage = config.storage === undefined ? defaultStorage() : config.storage;
    this.theme = new ThemeSetting(storage, config.theme);
    this.#memory = new ConnectionMemory(storage);
    this.#activity = new ActivityLog(
      storage,
      this.networkOf,
      () => {
        this.#state = { ...this.#state, activity: this.#activity.items };
        this.#notify();
      },
      () => this.#extension,
    );
    this.#signIn = new SignInTracker(config.signIn, () => {
      this.#state = { ...this.#state, ...this.#signIn.state };
      this.#notify();
    });
    this.ethereum = new EthereumReader(this.networkOf("eip155:1"));
    this.usesEthereum = config.chains.some(
      (chain) => chain.startsWith("eip155:") && chain !== KISINODE_CHAIN_ID,
    );
    this.usesSolana = config.chains.some((chain) => chain.startsWith("solana:"));
  }

  readonly subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };

  readonly getSnapshot = (): JabatState => this.#state;

  /** Returns what is known about a network. Always the same object for the same network. */
  readonly networkOf = (chainId: string): Network => {
    const network =
      this.#networks.get(chainId) ?? describeNetwork(chainId, this.config.networks?.[chainId]);
    this.#networks.set(chainId, network);
    return network;
  };

  /**
   * Restores the last connection, and starts looking for extension wallets.
   *
   * Returns a function that lets go of everything, without ending the session.
   */
  start(): () => void {
    const stopTheme = this.theme.start();
    const stopActivity = this.#activity.start();
    this.#restore();
    const stopWatchingStorage = this.#memory.watch(() => this.#followOtherTab());
    const stopWatchingWallets = watchExtensions(this.config.chains, (wallets) => {
      this.#state = { ...this.#state, wallets };
      this.#notify();
      // The extension to return to may only have announced itself now.
      this.#restore();
    });
    const handleVisibility = (): void => {
      if (document.visibilityState === "visible") void this.#signIn.check();
    };
    document.addEventListener("visibilitychange", handleVisibility);
    return () => {
      document.removeEventListener("visibilitychange", handleVisibility);
      stopWatchingStorage();
      stopWatchingWallets();
      stopActivity();
      stopTheme();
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
        const saved: SavedConnection = { kind: "extension", key: extensionKey(wallet) };
        await this.#adoptExtension(session, wallet, attempt, saved, { isNew: true });
      } else {
        const session = await this.#pair(attempt);
        if (session) this.#adoptRelaySession(session, attempt, passkeyWallet, { isNew: true });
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
    this.#forget();
    this.#letGo();
  };

  /**
   * Works with another of the approved networks from now on. An extension is asked to switch too,
   * and to add the network if it does not have it. Rejects if the user declines that.
   */
  readonly switchChain = async (chainId: string): Promise<void> => {
    const { wallet, accounts } = this.#state;
    const attempt = this.#attempt;
    if (select(accounts, { chainId }).chainId !== chainId) {
      throw new JabatError("invalid_argument", `The wallet did not approve ${chainId}`);
    }
    if (wallet) await switchChain(wallet, this.networkOf(chainId));
    if (attempt === this.#attempt) this.#choose({ chainId });
  };

  /** Works with another of the approved accounts from now on. */
  readonly selectAccount = (address: string): void => this.#choose({ address });

  /**
   * Asks the wallet to sign in with the account in use. It never rejects: look at `signInStatus` and
   * `signInError` for the outcome.
   */
  readonly signIn = async (): Promise<void> => {
    const { session, chainId, address } = this.#state;
    if (!session) throw new JabatError("invalid_argument", "Connect a wallet before signing in");
    await this.#signIn.signIn(session, `${chainId}:${address}`);
  };

  /**
   * Sends several calls with as few approvals as the wallet allows, and returns the id that `activity`
   * lists them under. With `isAtomic`, either all of them happen or none, and it rejects with the
   * code 5760 if the wallet cannot promise that.
   *
   * A wallet that takes only one at a time gets the next when the last is confirmed, if the network
   * has an RPC URL. If the user stops in between, the rest is not sent, and the status is `partial`.
   */
  readonly sendCalls = async (
    calls: readonly Call[],
    options: { readonly isAtomic?: boolean } = {},
  ): Promise<string> => {
    const { session, chainId, address } = this.#state;
    if (!session) throw new JabatError("invalid_argument", "Connect a wallet before sending");
    const network = this.networkOf(chainId);
    const attempt = this.#attempt;
    const id = await sendCalls(session, {
      ...options,
      chainId,
      from: address,
      calls,
      ...(network.rpcUrl && { waitBetween: (hash: string) => waitUntilConfirmed(network, hash) }),
    });
    if (attempt === this.#attempt) this.#activity.combine(id, chainId, address, calls);
    return id;
  };

  /** Signs out of your server, but stays connected to the wallet. */
  readonly signOut = (): void => this.#signIn.signOut();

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
    const { signIn: _, ...options } = this.config;
    const signIn = await this.#signIn.prepare();
    if (attempt !== this.#attempt) return null;
    const pairing = await createPairing({ ...options, ...(signIn && { signIn }) });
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
        this.#adoptRelaySession(session, ++this.#attempt, passkeyWallet, { isNew: false });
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
      await this.#adoptExtension(session, wallet, attempt, saved, { isNew: false });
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
    { isNew }: Origin,
  ): void {
    const kind = passkeyWallet ? "passkey" : "relay";
    // The user has just chosen the account that they signed in with.
    const wish = session.signIn
      ? parseAccount(session.signIn.account)
      : this.#memory.readSelection();
    const saved: SavedConnection = { kind, session: session.save() };
    const origin = { isNew, proof: session.signIn };
    this.#adopt(session, null, attempt, saved, wish, origin, passkeyWallet);
  }

  async #adoptExtension(
    session: Session,
    wallet: ExtensionWallet,
    attempt: number,
    saved: SavedConnection,
    origin: Origin,
  ): Promise<void> {
    // The extension shows its network to the user, so that one counts more than the last one here.
    const chainId = await currentChain(wallet);
    const wish = { ...this.#memory.readSelection(), ...(chainId && { chainId }) };
    this.#adopt(session, wallet, attempt, saved, wish, origin);
    if (attempt !== this.#attempt) return;
    this.#stopFollowing = watchChain(wallet, (chainId) => {
      // On a network that the app does not use, the next request brings the extension back.
      if (select(this.#state.accounts, { chainId }).chainId === chainId) this.#choose({ chainId });
    });
  }

  #choose(wish: Partial<Selection>): void {
    const state = this.#state;
    if (state.status !== "connected") return;
    const { chainId, address } = state;
    const selection = select(state.accounts, { chainId, address, ...wish });
    this.#memory.writeSelection(selection);
    this.#signIn.follow(selection.address);
    this.#update({ ...state, ...selection });
  }

  /** Forgets everything about the connection that is over. */
  #forget(): void {
    this.#memory.clear();
    this.#activity.clear();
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
    adopted: Session,
    wallet: ExtensionWallet | null,
    attempt: number,
    saved: SavedConnection,
    wish: Partial<Selection>,
    { isNew, proof = null }: Origin,
    passkeyWallet: PasskeyWallet | null = null,
  ): void {
    if (attempt !== this.#attempt) {
      void adopted.disconnect();
      return;
    }
    this.#pairing = null;
    this.#extension = wallet && adopted;
    const session = new ObservedSession(adopted, (request) => {
      // The wallet has already said what it can do, so it does not have to open for that.
      const isQuestion = request.method === "wallet_getCapabilities";
      const dismiss = passkeyWallet && !isQuestion && this.#summonWallet();
      return (result) => {
        if (dismiss) dismiss();
        if (result === undefined || attempt !== this.#attempt) return;
        this.#activity.record(request, result, this.#state.address ?? "");
      };
    });
    const update = (accounts: readonly string[], wish: Partial<Selection>): void => {
      const walletWindow = this.#openRequests > 0 ? this.#state.walletWindow : "closed";
      const selection = select(accounts, wish);
      this.#signIn.follow(selection.address);
      this.#update({
        status: "connected",
        uri: null,
        wallet,
        passkeyWallet,
        walletWindow,
        session,
        accounts,
        ...selection,
        error: null,
      });
    };
    // Extensions put the account first that the user has just chosen.
    session.onAccountsChange((accounts) => {
      update(accounts, { chainId: this.#state.chainId ?? "" });
    });
    session.onDisconnect(() => {
      if (attempt !== this.#attempt) return;
      this.#signIn.end();
      this.#forget();
      this.#update(DISCONNECTED);
    });
    this.#memory.write(saved);
    const { address } = select(session.accounts, wish);
    if (isNew) this.#signIn.begin(address, proof);
    else this.#signIn.resume(address);
    update(session.accounts, wish);
  }

  /** Stops whatever is going on in this tab. The session itself goes on. */
  #letGo(): void {
    this.#attempt++;
    this.#pairing?.cancel();
    this.#pairing = null;
    this.#stopFollowing();
    this.#stopFollowing = () => {};
    this.#state.session?.close();
    this.#extension = null;
    this.#signIn.release();
    this.#update(DISCONNECTED);
  }

  #update(connection: ConnectionState): void {
    const { wallets, activity } = this.#state;
    this.#state = { ...connection, ...this.#signIn.state, wallets, activity };
    this.#notify();
  }

  #notify(): void {
    for (const listener of this.#listeners) listener();
  }
}
