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
- Add a test that fails without your change.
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

## Changing the protocol

A change to the bytes on the wire has to update [docs/PROTOCOL.md](docs/PROTOCOL.md) and, where they
are affected, [docs/test-vectors.json](docs/test-vectors.json) in the same pull request. Other
implementations rely on both.
