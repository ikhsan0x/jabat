# Example app and demo wallet

- `demo.html` is an app that connects a wallet with `@jabat/react` and asks it to sign a message.
- `server.ts` is the server of that app. It checks that visitors own the account that they sign in with.
- `wallet.html` is a stand-in for a wallet, built with `@jabat/core`. Its key is a throwaway,
  which signs messages but no transactions.
- `passkey.html` is a wallet that opens with a fingerprint, built with `@jabat/passkey`. Its keys and
  signatures are real, but it connects only to Sepolia, a test network.

`pnpm demo`, from the root of the repository, starts all of them together with a local relay. It also serves
[the page without a framework](../vanilla).

A hosted copy runs at [jabat.kevincode.space/demo](https://jabat.kevincode.space/demo), with the relay at
`wss://jabat-relay.kevincode.space`. Both are for trying Jabat, and can change or go away at any time. Run
your own relay for anything else.

## Networks

The balance and the transactions come from free public endpoints, which are listed in `src/networks.ts` and in
`public/_headers`. They see the address of whoever connects. Use your own in a real app.

## Google Drive

The fingerprint wallet needs no cloud, because its passkey brings it back. It can keep a copy there, for people who add
more passkeys. Without a client id, that goes into a stand-in, which is only in the same browser.
To use Google Drive, [create a client id](../../packages/passkey/README.md#set-up-google-drive), and start the demo or the
build with it. It is public anyway, so it is no secret:

```bash
VITE_GOOGLE_CLIENT_ID=1234.apps.googleusercontent.com pnpm demo
```

The redirect URI is the address of the wallet: `http://localhost:5173/passkey.html` for the demo, and
`https://your.domain/passkey` when hosted.

The hosted copy has the wallet and the app on one domain, which is fine for a demo only. A real wallet needs a
domain of its own.

## Host it yourself

Change the relay in `src/relay.ts` and in `public/_headers`. Then build the site from the root of the
repository, and serve `examples/react-app/dist` with any web server. Send the requests below `/api/` to
`server.ts`, or remove `signIn` from the config in `src/app.tsx`:

```bash
pnpm build && pnpm --filter @jabat/example-react-app build
```

The hosted copy is part of the [website](../../website).
