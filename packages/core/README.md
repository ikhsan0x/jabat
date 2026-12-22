# @jabat/core

The [Jabat](https://github.com/ikhsan0x/jabat) protocol, for apps and wallets. Experimental and not audited.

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

For viem, ethers and other Ethereum libraries, turn a session into an EIP-1193 provider:

```ts
import { createEthereumProvider } from "@jabat/core";

const provider = createEthereumProvider(session);
```

The session ends when either side disconnects, or after seven days. A lost connection does not end it. To
keep it across reloads, store what `session.save()` returns and pass it to `resumeAppSession` later:

```ts
import { resumeAppSession } from "@jabat/core";

localStorage.setItem("session", session.save());
// After a reload:
const resumed = resumeAppSession(localStorage.getItem("session") ?? "");
```

What `save()` returns contains the key of the session. A script that can read it can send requests to the
wallet, which the user still has to approve.

## In a wallet

See [docs/WALLETS.md](https://github.com/ikhsan0x/jabat/blob/main/docs/WALLETS.md).

## Errors

- `JabatError`: the connection failed. Its `code` says why, for example `rejected` or `timeout`.
- `RpcError`: the wallet answered a request with an error. Its `code` is a JSON-RPC or EIP-1193
  code, such as 4001 when the user declined.
