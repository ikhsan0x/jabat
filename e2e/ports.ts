/** Not the ports of `pnpm demo`, so that both can run at the same time. */
export const SITE_PORT = 4300;
/** The same website, made with a client id of Google. */
export const GOOGLE_PORT = 4301;
export const RELAY_PORT = 8788;

/**
 * Browsers trust everything below `localhost` like a page with HTTPS. On `localhost` itself, the
 * examples would use the relay of `pnpm demo`.
 */
export const SITE_HOST = `jabat.localhost:${SITE_PORT}`;
export const GOOGLE_HOST = `jabat.localhost:${GOOGLE_PORT}`;
export const SITE_URL = `http://${SITE_HOST}`;
export const GOOGLE_URL = `http://${GOOGLE_HOST}`;
export const RELAY_URL = `ws://127.0.0.1:${RELAY_PORT}`;

/** The relay that the website is built for. The tests lead it to the local one. */
export const PUBLIC_RELAY_URL = "wss://jabat-relay.kevincode.space";
