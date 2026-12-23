# @jabat/core

The [Jabat](https://github.com/ikhsan0x/jabat) protocol, for apps and wallets. Experimental and not audited.

```bash
npm install @jabat/core
```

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

`watchExtensions` and `connectExtension` open the same kind of session with a browser extension, for Ethereum
or Solana, depending on the chains you ask for:

```ts
import { connectExtension, watchExtensions } from "@jabat/core";

const chains = ["eip155:1", "solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp"];
watchExtensions(chains, ([wallet]) => {
  if (wallet) void connectExtension(wallet, { chains });
});
```

A Solana session answers these methods. Messages and signatures are base58, transactions base64, and
`pubkey` is only needed if there are several accounts:

| Method                          | `params`                                 | Result            |
| ------------------------------- | ---------------------------------------- | ----------------- |
| `solana_signMessage`            | `{ message, pubkey? }`                   | `{ signature }`   |
| `solana_signTransaction`        | `{ transaction, pubkey? }`               | `{ transaction }` |
| `solana_signAndSendTransaction` | `{ transaction, pubkey?, sendOptions? }` | `{ signature }`   |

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

## Several transactions at once

`sendCalls` sends a batch with as few approvals as the wallet allows, and `getCallsStatus` tells how it went:

```ts
import { getCallsStatus, sendCalls } from "@jabat/core";

const chainId = "eip155:1";
const id = await sendCalls(session, {
  chainId,
  from,
  calls: [{ to: token, data }, { to: exchange }],
});
const { outcome } = await getCallsStatus(session, {
  chainId,
  id,
  // Any RPC endpoint can answer this, also while the wallet is closed.
  fetchReceipt: (hash) => rpc("eth_getTransactionReceipt", [hash]),
});
```

Wallets that know no batches are asked for one call after the other. Pass `isAtomic: true` if either all or none must
happen, and `waitBetween` to wait until each is confirmed.

`createEthereumProvider` does the same for `wallet_sendCalls`, so viem and wagmi can send batches to every wallet. Give
it `read` to answer what only reads the chain, such as `eth_getTransactionReceipt`.

## Signing in

`createPairing` takes a `signIn` request, so that the wallet can sign in while it connects. Wallets that do not
support it only connect, and then `requestSignIn` asks them separately:

```ts
import { createPairing, requestSignIn } from "@jabat/core";

const signIn = {
  domain: location.host,
  uri: location.origin,
  nonce: await getNonceFromYourServer(),
  issuedAt: new Date().toISOString(),
};
const pairing = await createPairing({ relayUrl, metadata, chains, signIn });
const session = await pairing.approval;
const [account] = session.accounts;
const { message, signature } = session.signIn ?? (await requestSignIn(session, account, signIn));
```

Your server checks the result with `@jabat/core/sign-in`, which is small and does not contain the protocol. See
[how to do that](https://github.com/ikhsan0x/jabat/tree/main/packages/react#signing-in).

## In a wallet

See [docs/WALLETS.md](https://github.com/ikhsan0x/jabat/blob/main/docs/WALLETS.md).

## Errors

- `JabatError`: the connection failed. Its `code` says why, for example `rejected` or `timeout`.
- `RpcError`: the wallet answered a request with an error. Its `code` is a JSON-RPC or EIP-1193
  code, such as 4001 when the user declined.
- `SignInError`: the user did not sign in. Its `code` says why, for example `wrong_nonce` or `expired`.
