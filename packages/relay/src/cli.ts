#!/usr/bin/env node
import { startRelay } from "./index.ts";

const { HOST = "127.0.0.1", PORT = "8787" } = process.env;
const { CLIENT_ADDRESS_HEADER, REDIS_URL, PUSH_HOSTS } = process.env;
const port = Number(PORT);
if (!Number.isInteger(port) || port < 0 || port > 65_535) {
  console.error(`PORT must be a number from 0 to 65535, not "${PORT}"`);
  process.exit(1);
}

try {
  const relay = await startRelay({
    host: HOST,
    port,
    ...(CLIENT_ADDRESS_HEADER && { clientAddressHeader: CLIENT_ADDRESS_HEADER }),
    ...(REDIS_URL && { redisUrl: REDIS_URL }),
    ...(PUSH_HOSTS && { pushHosts: PUSH_HOSTS.split(",").map((host) => host.trim()) }),
  });
  console.log(`Jabat relay listening on ${relay.url}`);
  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    process.once(signal, () => void relay.close());
  }
} catch (error) {
  console.error(`Could not start the relay: ${error instanceof Error ? error.message : error}`);
  process.exit(1);
}
