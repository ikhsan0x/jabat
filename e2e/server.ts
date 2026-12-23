/** Starts everything that the tests need: the built website, twice, and a relay. */
import { existsSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { startRelay } from "@jabat/relay";
import { build } from "vite";
import { GOOGLE_HOST, GOOGLE_PORT, RELAY_PORT, SITE_HOST, SITE_PORT } from "./ports.ts";
import { serveSite } from "./serve-site.ts";

const site = join(import.meta.dirname, "../website/dist");
if (!existsSync(site)) throw new Error("Build the website first, with `pnpm website`");

// All tests have the same address, so the usual limits would stop them.
await startRelay({
  port: RELAY_PORT,
  connectionsPerMinute: 100_000,
  maxConnectionsPerAddress: 10_000,
  framesPerSecond: 10_000,
});
createServer(serveSite(site, SITE_HOST)).listen(SITE_PORT);

// Without a client id, the wallet uses a stand-in for Google Drive.
process.env.VITE_GOOGLE_CLIENT_ID = "test.apps.googleusercontent.com";
const withGoogle = join(import.meta.dirname, ".google");
await build({
  root: join(import.meta.dirname, "../examples/react-app"),
  logLevel: "error",
  build: { outDir: withGoogle, emptyOutDir: true },
});
createServer(serveSite(withGoogle, GOOGLE_HOST)).listen(GOOGLE_PORT);
