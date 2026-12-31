/**
 * The server that visitors of the demo sign in to. It runs in Node and on Cloudflare Workers.
 *
 * It keeps nothing: what it has to remember is in cookies that only it can sign. A server with a
 * database should store the nonces there, and delete each one when it is used.
 */
import { createNonce, SignInError, verifySignIn } from "@jabat/core/sign-in";

export interface ServerOptions {
  /** The host that visitors sign in to, such as `app.example.com`. */
  readonly domain: string;
  /** Signs the cookies. Whoever knows it can sign in as anyone. */
  readonly secret: string;
}

const NONCE = { name: "jabat-nonce", seconds: 10 * 60 };
const SESSION = { name: "jabat-session", seconds: 24 * 60 * 60 };
/** Has to fit a signature of Kisinode, which is much longer than others. */
const MAX_BODY_LENGTH = 10_000;
/** Only Kisinode itself can check the signatures of its accounts. */
const RPC_URLS = { "eip155:5474": "https://rpc.kevincode.space" };

type Kind = typeof NONCE | typeof SESSION;

/** Returns a function that answers the requests below `/api/`. */
export function createServer(options: ServerOptions): (request: Request) => Promise<Response> {
  const { domain, secret } = options;
  if (secret.length < 32) throw new Error("The secret needs at least 32 characters");
  const encoder = new TextEncoder();
  const key = crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"],
  );

  /** Returns a cookie that holds the value, or one that deletes it if there is none. */
  const createCookie = async (kind: Kind, value: string | null): Promise<string> => {
    const flags = `Path=/api; HttpOnly; SameSite=Strict${isLocal(domain) ? "" : "; Secure"}`;
    if (value === null) return `${kind.name}=; Max-Age=0; ${flags}`;
    const content = `${value}.${Date.now() + kind.seconds * 1000}`;
    // The name is signed too, so that one kind of cookie cannot stand in for the other.
    const signed = encoder.encode(`${kind.name}.${content}`);
    const signature = toHex(await crypto.subtle.sign("HMAC", await key, signed));
    return `${kind.name}=${content}.${signature}; Max-Age=${kind.seconds}; ${flags}`;
  };

  /** Returns the value of a cookie that this server made, if it is still good. */
  const readCookie = async (request: Request, kind: Kind): Promise<string | null> => {
    const cookies = (request.headers.get("cookie") ?? "").split("; ");
    const cookie = cookies.find((item) => item.startsWith(`${kind.name}=`));
    const [value = "", expiresAt = "", signature = ""] =
      cookie?.slice(kind.name.length + 1).split(".") ?? [];
    const signed = encoder.encode(`${kind.name}.${value}.${expiresAt}`);
    const isOurs = await crypto.subtle.verify("HMAC", await key, fromHex(signature), signed);
    return isOurs && Number(expiresAt) > Date.now() ? value : null;
  };

  const signIn = async (request: Request): Promise<Response> => {
    const proof = parseProof(await request.text());
    if (!proof) return answer(400, { error: "invalid_request" });
    // Whatever comes of it, the nonce is used up.
    const cookies = [await createCookie(NONCE, null)];
    try {
      const nonce = (await readCookie(request, NONCE)) ?? "";
      const { address } = await verifySignIn({ ...proof, domain, nonce, rpcUrls: RPC_URLS });
      cookies.push(await createCookie(SESSION, address));
      return answer(200, { address }, cookies);
    } catch (error) {
      if (!(error instanceof SignInError)) throw error;
      return answer(401, { error: error.code }, cookies);
    }
  };

  return async (request) => {
    const { pathname } = new URL(request.url);
    if (request.method === "POST") {
      // Other websites cannot send the cookies along, and have no business here anyway.
      if (hostOf(request.headers.get("origin")) !== domain) return answer(403, {});
      if (pathname === "/api/sign-in") return signIn(request);
      if (pathname === "/api/sign-out") {
        const cookies = [await createCookie(NONCE, null), await createCookie(SESSION, null)];
        return answer(200, {}, cookies);
      }
    }
    if (request.method === "GET") {
      if (pathname === "/api/nonce") {
        const nonce = createNonce();
        return answer(200, { nonce }, [await createCookie(NONCE, nonce)]);
      }
      if (pathname === "/api/session") {
        return answer(200, { address: await readCookie(request, SESSION) });
      }
    }
    return answer(404, {});
  };
}

function answer(status: number, body: object, cookies: readonly string[] = []): Response {
  const response = Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
  for (const cookie of cookies) response.headers.append("Set-Cookie", cookie);
  return response;
}

function parseProof(body: string): { message: string; signature: string } | null {
  if (body.length > MAX_BODY_LENGTH) return null;
  try {
    const { message, signature } = JSON.parse(body);
    return typeof message === "string" && typeof signature === "string"
      ? { message, signature }
      : null;
  } catch {
    return null;
  }
}

function hostOf(origin: string | null): string | null {
  return origin && URL.canParse(origin) ? new URL(origin).host : null;
}

/** Browsers do not take secure cookies from a page without TLS. */
function isLocal(domain: string): boolean {
  return /^localhost(?::\d+)?$/.test(domain);
}

function toHex(buffer: ArrayBuffer): string {
  return Array.from(new Uint8Array(buffer), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function fromHex(text: string): Uint8Array<ArrayBuffer> {
  return Uint8Array.from(text.match(/../g) ?? [], (byte) => Number.parseInt(byte, 16));
}
