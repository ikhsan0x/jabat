import type { RequestOptions, Session, WalletRequest } from "@jabat/core";

/**
 * A wallet on a website of its own that opens with a fingerprint, made with `@jabat/passkey`.
 *
 * It runs only while its window is open, so Jabat opens the window whenever the wallet is needed.
 */
export interface PasskeyWallet {
  readonly name: string;
  /**
   * The page of the wallet. Jabat opens it with one of these after the `#`: a pairing URI,
   * `request` when the app is waiting for an answer, or a {@link PasskeyWalletPage}.
   */
  readonly url: string;
}

/** What the user can take care of in their wallet. */
export type PasskeyWalletPage = "backup" | "phrase" | "passkeys";

const WINDOW_NAME = "jabat-wallet";
const WIDTH = 420;
const HEIGHT = 720;

/** Opens the wallet, or brings its window to the front. Returns whether the browser allowed it. */
export function openWalletWindow(wallet: PasskeyWallet, hash: string): boolean {
  const url = new URL(wallet.url, window.location.href);
  url.hash = hash;
  const left = Math.round(window.screenX + (window.outerWidth - WIDTH) / 2);
  const top = Math.round(window.screenY + (window.outerHeight - HEIGHT) / 3);
  // Phones ignore the size, and open a tab.
  const features = `popup,width=${WIDTH},height=${HEIGHT},left=${left},top=${top}`;
  // Without an address, a window that is open already keeps its page.
  const opened = window.open("", WINDOW_NAME, features);
  if (!opened) return false;
  // A wallet that is open gets the request through the relay. To load its page again now could lose
  // the request, because the old page may have received it a moment ago.
  if (hash !== "request" || isBlank(opened)) opened.location.href = url.href;
  opened.focus();
  return true;
}

function isBlank(opened: Window): boolean {
  try {
    return opened.location.href === "about:blank";
  } catch {
    // Browsers do not let an app read the address of another website, so the wallet is there.
    return false;
  }
}

/** Browsers only open windows right after a click. Older ones do not say whether it is too late. */
export function canOpenWindow(): boolean {
  return navigator.userActivation?.isActive !== false;
}

/** A session that opens the wallet for every request. */
export class WindowSession implements Session {
  readonly #session: Session;
  /** Opens the wallet. Returns a function to call when the request is over. */
  readonly #summon: () => () => void;

  constructor(session: Session, summon: () => () => void) {
    this.#session = session;
    this.#summon = summon;
  }

  get accounts(): readonly string[] {
    return this.#session.accounts;
  }

  async request(request: WalletRequest, options?: RequestOptions): Promise<unknown> {
    const dismiss = this.#summon();
    try {
      return await this.#session.request(request, options);
    } finally {
      dismiss();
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
