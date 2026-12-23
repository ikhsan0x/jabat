# Contributing

You need Node.js 22.18 or later and [pnpm](https://pnpm.io).

```bash
pnpm install
```

```bash
pnpm check
```

`pnpm check` runs what CI runs: lint, type checks, tests and build. `pnpm format` fixes most lint
findings, and `pnpm demo` starts the example app with a demo wallet.

What users do in a browser has tests of its own, in [e2e](e2e). They need Chromium, which you install once:

```bash
pnpm --filter @jabat/e2e exec playwright install --only-shell chromium
```

```bash
pnpm test:browser
```

A few tests of the relay need Redis, and are skipped without it. To run them too, start one and tell the
tests where it is:

```bash
docker run --rm -p 6379:6379 redis:8-alpine
```

```bash
TEST_REDIS_URL=redis://localhost:6379 pnpm test
```

## Pull requests

- Open an issue first for anything that changes the protocol or a public API.
- Add a test that fails without your change. If users would see the difference, add one to [e2e](e2e) as well.
- Run `pnpm changeset` if the change affects a published package.
- Write code comments and documentation in English.

## Adding a wallet to the suggestions

A wallet needs no entry to work: installed wallets that support EIP-6963 are found by themselves. The
list in [catalog.ts](packages/react/src/wallets/catalog.ts) only suggests wallets to people who do not
have them yet. Because a suggestion is a kind of trust, an entry needs all of this, with the evidence
in the pull request:

- The extension is in the Chrome Web Store and has at least 10,000 users.
- The code of the published extension announces a provider through EIP-6963, and the script that does so
  handles `eth_requestAccounts`.
- `rdns` is copied from that code. Public wallet lists have several wrong ones, and a wrong one makes
  the wallet appear twice.
- `website` is the one its store page names.
- The icon is the one in the extension, as a 96 by 96 pixel WebP file.

`appLink` is optional. It opens the app the user is on inside the wallet's phone app, and needs this evidence:

- The documentation of the wallet describes the link: [MetaMask](https://docs.metamask.io/metamask-connect/evm/guides/metamask-exclusive/use-deeplinks/),
  [Phantom](https://docs.phantom.com/phantom-deeplinks/other-methods/browse),
  [Coinbase Wallet](https://docs.cdp.coinbase.com/coinbase-wallet/developer-guidance/mobile-dapp-integration),
  [OKX Wallet](https://web3.okx.com/onchainos/dev-docs/sdks/app-universal-link),
  [Ronin Wallet](https://docs.skymavis.com/ronin/wallet/guides/use-deep-links),
  [Backpack](https://docs.backpack.app/deeplinks/other-methods/browse) and
  [Bitget Wallet](https://web3.bitget.com/en/docs/configuration/deeplink).
- The domain of the link names the app in `/.well-known/apple-app-site-association` and
  `/.well-known/assetlinks.json`. That is why Trust Wallet has none: its domain names no app.

## Changing the protocol

A change to the bytes on the wire has to update [docs/PROTOCOL.md](docs/PROTOCOL.md) and, where they
are affected, [docs/test-vectors.json](docs/test-vectors.json) in the same pull request. Other
implementations rely on both.
