/** The local relay that `pnpm demo` starts, or the public one for the hosted demo. */
export const RELAY_URL: string = import.meta.env.DEV
  ? "ws://localhost:8787"
  : "wss://jabat-relay.kevincode.space";
