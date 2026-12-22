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

## Pull requests

- Open an issue first for anything that changes the protocol or a public API.
- Add a test that fails without your change.
- Run `pnpm changeset` if the change affects a published package.
- Write code comments and documentation in English.

## Changing the protocol

A change to the bytes on the wire has to update [docs/PROTOCOL.md](docs/PROTOCOL.md) and, where they
are affected, [docs/test-vectors.json](docs/test-vectors.json) in the same pull request. Other
implementations rely on both.
