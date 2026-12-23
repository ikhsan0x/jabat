import { existsSync, readFileSync, statSync } from "node:fs";
import type { IncomingMessage, RequestListener, ServerResponse } from "node:http";
import { extname, join } from "node:path";
import { createServer as createSignInServer } from "../examples/react-app/server.ts";

const TYPES: Readonly<Record<string, string>> = {
  ".css": "text/css",
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".txt": "text/plain",
  ".woff2": "font/woff2",
};

interface Rule {
  readonly pattern: RegExp;
  readonly headers: [name: string, value: string][];
}

/** Reads the file in which Cloudflare looks for the headers of each address. */
function readRules(root: string): Rule[] {
  const rules: Rule[] = [];
  for (const line of readFileSync(join(root, "_headers"), "utf8").split("\n")) {
    if (line.startsWith("/")) {
      const pattern = line.trim().replaceAll(".", "\\.").replace("*", ".*");
      rules.push({ pattern: new RegExp(`^${pattern}$`), headers: [] });
    } else if (/^\s+\S/.test(line)) {
      const [, name = "", value = ""] = /^\s*([^:]+):\s*(.*)$/.exec(line) ?? [];
      rules.at(-1)?.headers.push([name, value]);
    }
  }
  return rules;
}

/**
 * Serves a built website like Cloudflare does: with the headers of its `_headers` file, without the
 * `.html` in addresses, and with a script that answers what is below `/api/`.
 */
export function serveSite(root: string, domain: string): RequestListener {
  const rules = readRules(root);
  const signIn = createSignInServer({
    domain,
    secret: "not a secret, because it only signs in to tests",
  });

  const answerApi = async (request: IncomingMessage, response: ServerResponse): Promise<void> => {
    const chunks: Uint8Array[] = [];
    for await (const chunk of request) chunks.push(chunk);
    const { method = "GET", headers } = request;
    const answer = await signIn(
      new Request(new URL(request.url ?? "/", `http://${domain}`), {
        method,
        headers: { cookie: headers.cookie ?? "", origin: headers.origin ?? "" },
        ...(method === "POST" && { body: Buffer.concat(chunks) }),
      }),
    );
    response.writeHead(answer.status, {
      "content-type": "application/json",
      "set-cookie": answer.headers.getSetCookie(),
    });
    response.end(await answer.text());
  };

  return (request, response) => {
    const { pathname } = new URL(request.url ?? "/", `http://${domain}`);
    if (pathname.startsWith("/api/")) {
      void answerApi(request, response);
      return;
    }
    for (const { pattern, headers } of rules) {
      if (pattern.test(pathname))
        for (const [name, value] of headers) response.setHeader(name, value);
    }
    if (pathname.endsWith(".html")) {
      response.writeHead(307, { location: pathname.replace(/(index)?\.html$/, "") }).end();
      return;
    }
    const path = join(root, pathname);
    const file = [join(path, "index.html"), path, `${path}.html`].find(
      (candidate) => existsSync(candidate) && statSync(candidate).isFile(),
    );
    if (!file) {
      response.writeHead(404).end("Not found");
      return;
    }
    response.setHeader("content-type", TYPES[extname(file)] ?? "application/octet-stream");
    response.end(readFileSync(file));
  };
}
