# @jabat/core

The [Jabat](../../README.md) protocol, for apps and wallets. Experimental and not audited.

## In an app

```ts
import { createPairing } from "@jabat/core";

const pairing = await createPairing({
  relayUrl: "wss://relay.example.com",
  metadata: { name: "My app", url: "https://app.example.com" },
  chains: ["eip155:1"],
});

showQrCode(pairing.uri);
const session = await pairing.approval;

const signature = await session.request({
  chainId: "eip155:1",
  method: "personal_sign",
  params: ["0x48656c6c6f", "0x1111111111111111111111111111111111111111"],
});
```

`watchInjectedWallets` and `connectInjected` open the same kind of session with a browser
extension wallet.

## In a wallet

See [docs/WALLETS.md](../../docs/WALLETS.md).

## Errors

- `JabatError`: the connection failed. Its `code` says why, for example `rejected` or `timeout`.
- `RpcError`: the wallet answered a request with an error. Its `code` is a JSON-RPC or EIP-1193
  code, such as 4001 when the user declined.
