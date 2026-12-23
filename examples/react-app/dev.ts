/** Starts a local relay together with the app and the demo wallet. */
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { createNonce } from "@jabat/core/sign-in";
import { startRelay } from "@jabat/relay";
import { createServer as createViteServer, type Plugin } from "vite";
import { createServer } from "./server.ts";

const relay = await startRelay({ port: 8787 });
const server = await createViteServer({
  root: import.meta.dirname,
  plugins: [startPage(), plainPage(), signInServer()],
});
await server.listen();

const url = server.resolvedUrls?.local[0] ?? "";
console.log(`App:         ${url}demo.html`);
console.log(`Demo wallet: ${url}wallet.html`);
console.log(`Fingerprint: ${url}passkey.html`);
console.log(`Plain page:  ${url}vanilla/`);
console.log(`Relay:       ${relay.url}`);

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, async () => {
    await Promise.all([server.close(), relay.close()]);
    process.exit(0);
  });
}

/** Leads to the app, because the front page is a part of the website and not of this example. */
function startPage(): Plugin {
  return {
    name: "start-page",
    configureServer: ({ middlewares }) => {
      middlewares.use((request, response, next) => {
        if (request.url !== "/") return next();
        response.writeHead(302, { Location: "/demo.html" });
        response.end();
      });
    },
  };
}

/** Serves the example without a framework as it is, together with the file that its script tag loads. */
function plainPage(): Plugin {
  const page = join(import.meta.dirname, "../vanilla");
  const library = join(import.meta.dirname, "../../packages/vanilla/dist/jabat.global.js");
  const types: Readonly<Record<string, string>> = {
    "app.js": "text/javascript",
    "index.html": "text/html",
    "jabat.global.js": "text/javascript",
    "style.css": "text/css",
  };
  return {
    name: "plain-page",
    configureServer: ({ middlewares }) => {
      middlewares.use("/vanilla", async (request, response, next) => {
        const name =
          new URL(request.url ?? "/", "http://localhost").pathname.slice(1) || "index.html";
        const type = types[name];
        if (!type) return next();
        response.setHeader("Content-Type", type);
        response.end(await readFile(name === "jabat.global.js" ? library : join(page, name)));
      });
    },
  };
}

/** Answers the requests to sign in, like the script of the website does. */
function signInServer(): Plugin {
  return {
    name: "sign-in-server",
    configureServer: ({ middlewares }) => {
      // Nobody stays signed in when it starts again.
      const secret = createNonce();
      middlewares.use(async (request, response, next) => {
        if (!request.url?.startsWith("/api/")) return next();
        const { host: domain } = new URL(server.resolvedUrls?.local[0] ?? "http://localhost");
        const { method = "GET", headers } = request;
        const chunks: Uint8Array[] = [];
        for await (const chunk of request) chunks.push(chunk);
        const answer = await createServer({ domain, secret })(
          new Request(new URL(request.url, `http://${domain}`), {
            method,
            headers: { cookie: headers.cookie ?? "", origin: headers.origin ?? "" },
            ...(method === "POST" && { body: Buffer.concat(chunks) }),
          }),
        );
        response.statusCode = answer.status;
        response.setHeader("Content-Type", "application/json");
        response.setHeader("Set-Cookie", answer.headers.getSetCookie());
        response.end(await answer.text());
      });
    },
  };
}
