/** Starts a local relay together with the app and the demo wallet. */
import { startRelay } from "@jabat/relay";
import { createServer } from "vite";

const relay = await startRelay({ port: 8787 });
const server = await createServer({ root: import.meta.dirname });
await server.listen();

const url = server.resolvedUrls?.local[0] ?? "";
console.log(`App:         ${url}`);
console.log(`Demo wallet: ${url}wallet.html`);
console.log(`Fingerprint: ${url}passkey.html`);
console.log(`Relay:       ${relay.url}`);

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, async () => {
    await Promise.all([server.close(), relay.close()]);
    process.exit(0);
  });
}
