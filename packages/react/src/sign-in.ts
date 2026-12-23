import {
  JabatError,
  requestSignIn,
  type Session,
  type SignInProof,
  type SignInRequest,
} from "@jabat/core";

/** How the user proves to your server that the account is theirs. */
export interface SignInConfig {
  /** Fetches a new nonce from your server. It has to be good for ten minutes, and for one use. */
  readonly getNonce: () => Promise<string>;
  /**
   * Sends the signature to your server, which checks it with `verifySignIn` of
   * `@jabat/core/sign-in`. Returns whether the server accepted it.
   */
  readonly verify: (proof: SignInProof) => Promise<boolean>;
  /** Asks your server which address is signed in, if there is one. */
  readonly getSession: () => Promise<string | null>;
  /** Tells your server to forget the visitor. */
  readonly signOut: () => Promise<unknown>;
  /** A sentence that the user signs along, in ASCII. */
  readonly statement?: string;
  /**
   * Whether the connection is of no use without it. If so, a user who does not sign in is
   * disconnected. Defaults to `true`.
   */
  readonly isRequired?: boolean;
}

/**
 * Whether the user is signed in: `unavailable` without a connection, or if the app does not use it,
 * `checking` while your server is asked, and `signing-in` while the wallet is.
 */
export type SignInStatus = "unavailable" | "checking" | "signed-out" | "signing-in" | "signed-in";

export interface SignInState {
  readonly signInStatus: SignInStatus;
  /** Why the last attempt to sign in failed, if it did. */
  readonly signInError: Error | null;
}

export const NO_SIGN_IN: SignInState = { signInStatus: "unavailable", signInError: null };

/** The server only has to keep a nonce for ten minutes, and a pairing may take five of them. */
const NONCE_LIFETIME_MS = 60_000;
/** Connecting is possible without a nonce, so a slow server holds it up only for so long. */
const PATIENCE_MS = 4_000;

/** Follows whether the user has proved that the account in use is theirs. */
export class SignInTracker {
  readonly #config: SignInConfig | undefined;
  readonly #onChange: () => void;
  #state: SignInState = NO_SIGN_IN;
  #address: string | null = null;
  /** Identifies the latest attempt. Whatever an older one still does is ignored. */
  #attempt = 0;
  /** What the server is doing. It gets one thing at a time, as the order matters. */
  #server: Promise<unknown> = Promise.resolve();
  #nonce: { readonly value: Promise<string>; readonly fetchedAt: number } | null = null;

  constructor(config: SignInConfig | undefined, onChange: () => void) {
    this.#config = config;
    this.#onChange = onChange;
  }

  get state(): SignInState {
    return this.#state;
  }

  /** Returns what to sign while pairing, or `null` if there is nothing to sign. */
  async prepare(): Promise<SignInRequest | null> {
    if (!this.#config) return null;
    const tooLate = new Promise<null>((resolve) => setTimeout(resolve, PATIENCE_MS, null));
    // The user can still sign in afterwards.
    return Promise.race([this.#createRequest(), tooLate]).catch(() => null);
  }

  /** Takes over a connection that is new, with what the wallet signed for it, if it did. */
  begin(address: string, proof: SignInProof | null): void {
    if (!this.#config) return;
    this.#start(address, proof ? "checking" : "signed-out");
    if (proof) {
      const { message, signature } = proof;
      void this.#run(async () => ({ message, signature }));
    }
  }

  /** Takes over a connection from before. The server may know the user still. */
  resume(address: string): void {
    if (!this.#config) return;
    this.#start(address, "checking");
    void this.check();
  }

  /** Keeps up with the account in use. Someone else has to sign in again. */
  follow(address: string): void {
    if (this.#address === null || isSameAddress(this.#address, address)) return;
    this.#forgetVisitor();
    this.#start(address, "signed-out");
  }

  /** The connection is over, and so is the visit to the server. */
  end(): void {
    this.#forgetVisitor();
    this.release();
  }

  /** Lets go of the connection, which goes on elsewhere. */
  release(): void {
    this.#attempt++;
    this.#address = null;
    this.#state = NO_SIGN_IN;
  }

  /** Asks the server whether the user is still signed in, for example after another tab changed it. */
  async check(): Promise<void> {
    const address = this.#address;
    const attempt = this.#attempt;
    if (!this.#config || !address || this.#state.signInStatus === "signing-in") return;
    try {
      await this.#server;
      const known = await this.#config.getSession();
      if (attempt !== this.#attempt) return;
      const isKnown = known !== null && isSameAddress(known, address);
      if (isKnown || this.#state.signInStatus !== "signed-out") {
        this.#become(isKnown ? "signed-in" : "signed-out");
      }
    } catch {
      // Without an answer, whoever was signed in stays so.
      const isUndecided = attempt === this.#attempt && this.#state.signInStatus === "checking";
      if (isUndecided) this.#become("signed-out");
    }
  }

  /** Asks the wallet to sign in with the account, which is a CAIP-10 id. */
  async signIn(session: Session, account: string): Promise<void> {
    if (!this.#config) throw new JabatError("invalid_argument", "The config has no signIn");
    if (this.#state.signInStatus === "signing-in") return;
    this.#attempt++;
    this.#become("signing-in");
    await this.#run(async () => requestSignIn(session, account, await this.#createRequest()));
  }

  /** Signs out, but stays connected. */
  signOut(): void {
    const { signInStatus } = this.#state;
    if (signInStatus === "unavailable" || signInStatus === "signed-out") return;
    this.#forgetVisitor();
    this.#attempt++;
    this.#become("signed-out");
  }

  #start(address: string, signInStatus: SignInStatus): void {
    this.#attempt++;
    this.#address = address;
    this.#state = { signInStatus, signInError: null };
  }

  /** Gets a proof and has the server check it. */
  async #run(getProof: () => Promise<SignInProof>): Promise<void> {
    const attempt = this.#attempt;
    const isOver = (): boolean => attempt !== this.#attempt;
    try {
      const proof = await getProof();
      if (isOver()) return;
      if (this.#state.signInStatus !== "checking") this.#become("checking");
      // The server forgets it, whatever the outcome.
      this.#nonce = null;
      const isAccepted = await this.#ask((server) => server.verify(proof));
      if (isOver()) return;
      if (!isAccepted) throw new Error("The server did not accept the signature");
      this.#become("signed-in");
    } catch (error) {
      if (isOver()) return;
      this.#become("signed-out", error instanceof Error ? error : new Error(String(error)));
    }
  }

  async #createRequest(): Promise<SignInRequest> {
    if (!this.#nonce || Date.now() - this.#nonce.fetchedAt > NONCE_LIFETIME_MS) {
      // Kept for the next attempt, because a server may only know the last one that it gave out.
      const nonce = { value: this.#ask((server) => server.getNonce()), fetchedAt: Date.now() };
      this.#nonce = nonce;
      nonce.value.catch(() => {
        if (this.#nonce === nonce) this.#nonce = null;
      });
    }
    const nonce = await this.#nonce.value;
    const { host, origin } = window.location;
    const statement = this.#config?.statement;
    return {
      domain: host,
      uri: origin,
      nonce,
      issuedAt: new Date().toISOString(),
      ...(statement !== undefined && { statement }),
    };
  }

  #forgetVisitor(): void {
    const { signInStatus } = this.#state;
    if (signInStatus === "unavailable" || signInStatus === "signed-out") return;
    this.#nonce = null;
    this.#ask((server) => server.signOut()).catch(() => {});
  }

  /** Waits until the server is done with what it was asked before. */
  #ask<T>(question: (server: SignInConfig) => Promise<T>): Promise<T> {
    const answer = this.#server.then(() => {
      if (!this.#config) throw new Error("The config has no signIn");
      return question(this.#config);
    });
    this.#server = answer.catch(() => {});
    return answer;
  }

  #become(signInStatus: SignInStatus, signInError: Error | null = null): void {
    this.#state = { signInStatus, signInError };
    this.#onChange();
  }
}

/** Ethereum addresses may differ in their capitals. Those of Solana may not. */
function isSameAddress(one: string, other: string): boolean {
  const isEthereum = one.startsWith("0x");
  return isEthereum ? one.toLowerCase() === other.toLowerCase() : one === other;
}
