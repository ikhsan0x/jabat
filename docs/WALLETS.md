# Adding Jabat to a wallet

Jabat is experimental and not audited. Do not ship it to users with real funds yet.

## Which way to go

| Your wallet                       | What to do                                                                                                                                             |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Browser extension                 | Announce yourself through [EIP-6963](https://eips.ethereum.org/EIPS/eip-6963), and Jabat apps find you. For pairing by link as well, use `@jabat/core` |
| Web or desktop with JavaScript    | Use `@jabat/core`                                                                                                                                      |
| React Native                      | Use `@jabat/core`, and load a `crypto.getRandomValues` polyfill first. Not tested yet                                                                  |
| Flutter, Swift, Kotlin and others | Implement [PROTOCOL.md](PROTOCOL.md) and check it against [test-vectors.json](test-vectors.json)                                                       |

## With `@jabat/core`

```ts
import { openPairing, RpcError, RpcErrorCode } from "@jabat/core";

// 1. The user scanned a QR code or followed a jabat: link.
const proposal = await openPairing(uri);

// 2. Show who is asking, and let the user decide.
const isApproved = await askToConnect(proposal.metadata, proposal.chains);
if (!isApproved) {
  await proposal.reject();
  return;
}

// 3. Share accounts, and answer requests from then on.
const session = await proposal.approve({
  accounts: ["eip155:1:0x1111111111111111111111111111111111111111"],
  onRequest: async ({ chainId, method, params }) => {
    if (method !== "personal_sign") {
      throw new RpcError(4200, `Unsupported method: ${method}`);
    }
    if (!(await askToSign(chainId, params))) {
      throw new RpcError(RpcErrorCode.UserRejected, "The user declined");
    }
    return sign(chainId, params);
  },
});

session.onDisconnect(() => showDisconnected());
```

[The demo wallet](../examples/react-app/src/wallet.tsx) is a complete example.

## Keep your users safe

- **Treat `metadata` as a claim.** Show the app's name and URL as unverified.
- **Ask for every signature.** `onRequest` runs for whatever the app sends. Never sign from it without
  showing the user what they sign.
- **List the methods you support** and refuse all others with code 4200.
- **Check `params` yourself.** Jabat checks the envelope, not the content of a request. In particular,
  check that the address in it is one you shared.
- **Never log the pairing URI.** It is a secret.

## Known limits

The session ends when either side loses its connection. Mobile systems cut connections of apps in the
background, so a mobile wallet has to stay open until the user is done. Resuming sessions is planned.
