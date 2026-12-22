/** Starts a local relay together with the app and the demo wallet. */
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { startRelay } from "@jabat/relay";
import { createServer, type Plugin } from "vite";

const relay = await startRelay({ port: 8787 });
const server = await createServer({ root: import.meta.dirname, plugins: [plainPage()] });
await server.listen();

const url = server.resolvedUrls?.local[0] ?? "";
console.log(`App:         ${url}`);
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
