import { bytesToHex, randomBytes } from "@noble/hashes/utils.js";
import type { CloudBackup } from "./cloud.ts";
import { PasskeyError } from "./errors.ts";
import { mergeVaults, parseVault, type Vault } from "./vault.ts";

export interface GoogleDriveOptions {
  /** The OAuth client id of a web application, from the Google Cloud console. It is not a secret. */
  readonly clientId: string;
  /**
   * A page of the wallet that calls {@link completeGoogleSignIn}, registered with the client id as
   * a redirect URI. Defaults to the page itself.
   */
  readonly redirectUrl?: string;
}

/** Lets the wallet see its own hidden folder, and nothing else in the user's Drive. */
const SCOPE = "https://www.googleapis.com/auth/drive.appdata";
const SIGN_IN_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const FILES_URL = "https://www.googleapis.com/drive/v3/files";
const UPLOAD_URL = "https://www.googleapis.com/upload/drive/v3/files";

const CHANNEL = "jabat-google";
const STATE_PREFIX = "jabat-google.";
const SIGN_IN_TIMEOUT_MS = 5 * 60_000;
/** Stops using a token a little before Google does. */
const TOKEN_MARGIN_MS = 60_000;

/**
 * Keeps vaults in a hidden folder of the user's Google Drive.
 *
 * Talks to Google directly. No script of Google runs in the page that handles the keys.
 */
export function googleDrive(options: GoogleDriveOptions): CloudBackup {
  return new GoogleDrive(options);
}

/**
 * Finishes the sign-in when Google sends the user back. Returns whether that was the case.
 *
 * Call it first thing on the page of `redirectUrl`, and show nothing if it returns `true`: the
 * window closes itself.
 */
export function completeGoogleSignIn(): boolean {
  const answer = new URLSearchParams(location.hash.slice(1));
  if (!answer.get("state")?.startsWith(STATE_PREFIX)) return false;
  history.replaceState(null, "", location.pathname + location.search);
  // Google cuts the tie to the window that opened this one, so they talk over a channel instead.
  const channel = new BroadcastChannel(CHANNEL);
  channel.postMessage(Object.fromEntries(answer));
  channel.close();
  window.close();
  return true;
}

class GoogleDrive implements CloudBackup {
  readonly name = "Google Drive";
  readonly #options: GoogleDriveOptions;
  #token: { readonly value: string; readonly expiresAt: number } | null = null;
  #giveUp: () => void = () => {};

  constructor(options: GoogleDriveOptions) {
    this.#options = options;
  }

  async connect(): Promise<void> {
    if (this.#validToken()) return;
    // Only the latest attempt counts. The browser cannot tell when the user closes the window.
    this.#giveUp();
    const { clientId, redirectUrl = location.origin + location.pathname } = this.#options;
    const state = STATE_PREFIX + bytesToHex(randomBytes(16));
    const url = new URL(SIGN_IN_URL);
    url.search = new URLSearchParams({
      client_id: clientId,
      redirect_uri: redirectUrl,
      response_type: "token",
      scope: SCOPE,
      state,
    }).toString();
    const answer = this.#waitForAnswer(state);
    if (!window.open(url, "jabat-google", "popup,width=480,height=680")) {
      this.#giveUp();
      await answer.catch(() => {});
      throw new PasskeyError("cloud_error", "The browser blocked the window of Google");
    }
    const { access_token: value, expires_in: lifetime, scope } = await answer;
    // The user can sign in, but untick the access to Drive.
    if (!value || !scope?.split(" ").includes(SCOPE)) {
      throw new PasskeyError("cloud_denied", "Google Drive was not allowed");
    }
    this.#token = { value, expiresAt: Date.now() + Number(lifetime) * 1000 - TOKEN_MARGIN_MS };
  }

  async load(): Promise<Vault[]> {
    const vaults = new Map<string, Vault>();
    for (const { id } of await this.#list()) {
      const vault = await this.#read(id);
      if (!vault) continue;
      const known = vaults.get(vault.id);
      vaults.set(vault.id, known ? mergeVaults(known, vault) : vault);
    }
    return [...vaults.values()];
  }

  async save(vault: Vault): Promise<Vault> {
    const name = fileName(vault);
    const file = (await this.#list()).find((candidate) => candidate.name === name);
    const stored = file && (await this.#read(file.id));
    const merged = stored ? mergeVaults(stored, vault) : vault;
    const id = file ? await this.#update(file.id, merged) : await this.#create(name, merged);
    // The user will rely on it, so look whether it is really there.
    const saved = await this.#read(id);
    if (JSON.stringify(saved) !== JSON.stringify(parseVault(JSON.stringify(merged)))) {
      throw new PasskeyError("cloud_error", "Google Drive did not keep the backup");
    }
    return merged;
  }

  #waitForAnswer(state: string): Promise<Readonly<Record<string, string>>> {
    return new Promise((resolve, reject) => {
      const channel = new BroadcastChannel(CHANNEL);
      const finish = (): void => {
        clearTimeout(timer);
        channel.close();
      };
      this.#giveUp = () => {
        finish();
        reject(new PasskeyError("cancelled", "The sign-in to Google was not finished"));
      };
      const timer = setTimeout(() => this.#giveUp(), SIGN_IN_TIMEOUT_MS);
      channel.onmessage = ({ data }) => {
        if (data?.state !== state) return;
        finish();
        resolve(data);
      };
    });
  }

  async #list(): Promise<{ readonly id: string; readonly name: string }[]> {
    const query = new URLSearchParams({
      spaces: "appDataFolder",
      fields: "files(id,name)",
      pageSize: "1000",
    });
    const response = await this.#request(`${FILES_URL}?${query}`);
    const { files } = (await response.json()) as { files: { id: string; name: string }[] };
    return files.filter(({ name }) => name.startsWith(FILE_PREFIX));
  }

  /** Returns `null` for a file that is damaged, so that it does not hide the others. */
  async #read(id: string): Promise<Vault | null> {
    const response = await this.#request(`${FILES_URL}/${id}?alt=media`);
    try {
      return parseVault(await response.text());
    } catch {
      return null;
    }
  }

  async #create(name: string, vault: Vault): Promise<string> {
    const boundary = bytesToHex(randomBytes(16));
    const metadata = { name, parents: ["appDataFolder"], mimeType: "application/json" };
    const parts = [metadata, vault].map(
      (part) =>
        `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(part)}\r\n`,
    );
    const response = await this.#request(`${UPLOAD_URL}?uploadType=multipart`, {
      method: "POST",
      headers: { "Content-Type": `multipart/related; boundary=${boundary}` },
      body: `${parts.join("")}--${boundary}--`,
    });
    return ((await response.json()) as { id: string }).id;
  }

  async #update(id: string, vault: Vault): Promise<string> {
    await this.#request(`${UPLOAD_URL}/${id}?uploadType=media`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(vault),
    });
    return id;
  }

  async #request(url: string, init: RequestInit = {}): Promise<Response> {
    const token = this.#validToken();
    if (!token) throw new PasskeyError("cloud_error", "Connect to Google Drive first");
    let response: Response;
    try {
      const headers = { ...init.headers, Authorization: `Bearer ${token}` };
      response = await fetch(url, { ...init, headers });
    } catch (cause) {
      throw new PasskeyError("cloud_error", "Could not reach Google Drive", { cause });
    }
    if (response.ok) return response;
    // The user can withdraw the permission at any time.
    if (response.status === 401) this.#token = null;
    throw new PasskeyError("cloud_error", `Google Drive answered with status ${response.status}`);
  }

  #validToken(): string | null {
    return this.#token && this.#token.expiresAt > Date.now() ? this.#token.value : null;
  }
}

const FILE_PREFIX = "jabat-wallet-";

function fileName({ id }: Vault): string {
  return `${FILE_PREFIX}${id}.json`;
}
