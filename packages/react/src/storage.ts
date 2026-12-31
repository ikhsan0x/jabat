import { isRecord, parseJsonObject } from "@jabat/core/protocol";
import type { Selection } from "./selection.ts";

/** Where the session is kept between visits. `localStorage` and `sessionStorage` both fit. */
export type SessionStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

/** How to get back to a wallet. */
export type SavedConnection =
  /** A session from `AppSession.save`. */
  | { readonly kind: "relay"; readonly session: string }
  /** The same, with the passkey wallet. */
  | { readonly kind: "passkey"; readonly session: string }
  /** An extension, which remembers the permission itself. */
  | { readonly kind: "extension"; readonly key: string };

const KEY = "jabat.connection";
const SELECTION_KEY = "jabat.selection";

/** Remembers the connection. Storage that is missing, full or blocked is treated as empty. */
export class ConnectionMemory {
  readonly #storage: SessionStorage | null;

  constructor(storage: SessionStorage | null) {
    this.#storage = storage;
  }

  read(): SavedConnection | null {
    try {
      const value = parseJsonObject(this.#storage?.getItem(KEY) ?? "");
      if (!isRecord(value)) return null;
      const { kind, session, key } = value;
      if ((kind === "relay" || kind === "passkey") && typeof session === "string") {
        return { kind, session };
      }
      if (kind === "extension" && typeof key === "string") return { kind, key };
    } catch {
      // Reading can throw when the browser blocks storage.
    }
    return null;
  }

  write(connection: SavedConnection): void {
    try {
      this.#storage?.setItem(KEY, JSON.stringify(connection));
    } catch {
      // The connection still works, but will not survive a reload.
    }
  }

  /** Returns the network and account that were in use last. */
  readSelection(): Partial<Selection> {
    try {
      const { chainId, address } =
        parseJsonObject(this.#storage?.getItem(SELECTION_KEY) ?? "") ?? {};
      if (typeof chainId === "string" && typeof address === "string") return { chainId, address };
    } catch {
      // As above.
    }
    return {};
  }

  /** Other tabs do not follow, because each can work with a network of its own. */
  writeSelection({ chainId, address }: Selection): void {
    try {
      this.#storage?.setItem(SELECTION_KEY, JSON.stringify({ chainId, address }));
    } catch {
      // As above.
    }
  }

  clear(): void {
    try {
      this.#storage?.removeItem(KEY);
      this.#storage?.removeItem(SELECTION_KEY);
    } catch {
      // Nothing was stored in the first place.
    }
  }

  /** Calls the handler when another tab changes the connection. Returns a function to stop. */
  watch(onChange: () => void): () => void {
    return watchStorage(this.#storage, KEY, onChange);
  }
}

/** Calls the handler when another tab changes the value. Returns a function to stop. */
export function watchStorage(
  storage: SessionStorage | null,
  key: string,
  onChange: () => void,
): () => void {
  const handleStorage = (event: StorageEvent): void => {
    // The key is null when the whole storage was cleared.
    if (event.storageArea === storage && (event.key === key || event.key === null)) onChange();
  };
  window.addEventListener("storage", handleStorage);
  return () => window.removeEventListener("storage", handleStorage);
}

/** Returns the `localStorage` of the browser, if there is one that can be used. */
export function defaultStorage(): SessionStorage | null {
  // Some servers have a `localStorage` too, but it would be shared by all visitors.
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}
