# Example app and demo wallet

- `index.html` is an app that connects a wallet with `@jabat/react` and asks it to sign a message.
- `wallet.html` is a stand-in for a wallet, built with `@jabat/core`. It holds no keys, and its signatures
  are fake.

`pnpm demo`, from the root of the repository, starts both together with a local relay.

A hosted copy runs at [jabat.kevincode.space](https://jabat.kevincode.space), with the relay at
`wss://jabat-relay.kevincode.space`. Both are for trying Jabat, and can change or go away at any time. Run
your own relay for anything else.

## Host it yourself

Change the relay in `src/relay.ts` and in `public/_headers`. Then build the site from the root of the
repository, and serve `examples/react-app/dist` with any web server:

```bash
pnpm build && pnpm --filter @jabat/example-react-app build
```

The hosted copy is part of the [website](../../website).
