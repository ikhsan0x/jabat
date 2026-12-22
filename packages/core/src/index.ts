export {
  type AppSession,
  type CreatePairingOptions,
  createPairing,
  type Pairing,
} from "./app.ts";
export { JabatError, type JabatErrorCode, RpcError, RpcErrorCode } from "./errors.ts";
export {
  type ConnectInjectedOptions,
  connectInjected,
  type Eip1193Provider,
  type InjectedWallet,
  watchInjectedWallets,
} from "./injected.ts";
export type { AppMetadata } from "./messages.ts";
export type { RequestOptions, Session, WalletRequest } from "./session.ts";
export {
  type ConnectTransport,
  type TopicHandlers,
  type Transport,
  WebSocketTransport,
} from "./transport.ts";
export { type PairingParams, PROTOCOL_VERSION, parsePairingUri } from "./uri.ts";
export {
  type ApproveOptions,
  type OpenPairingOptions,
  openPairing,
  type Proposal,
  type RequestHandler,
  type WalletSession,
} from "./wallet.ts";
