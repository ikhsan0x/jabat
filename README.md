<picture>
  <source media="(prefers-color-scheme: dark)" srcset="brand/logo-dark.svg">
  <img alt="Jabat" src="brand/logo-light.svg" width="220">
</picture>

# Jabat

An open protocol and SDK for connecting crypto wallets to apps.

_Jabat_ comes from _jabat tangan_, Indonesian for "handshake": the app and the wallet greet each
other directly, and whoever carries the messages cannot read them.

> [!WARNING]
> Jabat is experimental. The protocol may still change, and nobody has audited it. Do not use it
> to protect real funds yet.

**[Documentation](https://jabat.kevincode.space/docs/)** · **[Demo](https://jabat.kevincode.space/demo)**

## What it does

- **[No API key](#no-api-key)**, no project id, and no account to create. An app needs only the address of a
  relay, which you can run yourself.
- **QR code and deep link pairing** between an app and any wallet that supports Jabat.
- **Browser extension wallets** for Ethereum, through [EIP-6963](https://eips.ethereum.org/EIPS/eip-6963), and
  for Solana, through the [Wallet Standard](https://github.com/wallet-standard/wallet-standard), behind the
  same `Session` interface. The connect window lists every one that is installed, and suggests well-known
  Ethereum ones that are not.
- **[Kisinode](packages/react#kisinode)**, a test network for the contracts of Ethereum whose accounts have
  post-quantum keys, with its own wallet, addresses and names.
- **Wallets that open with a fingerprint.** The user's password manager brings them to all of their devices, so
  nobody has to install anything, remember a password, or take care of a backup.
- **End-to-end encryption.** Relays forward messages that they cannot read.
- **Sessions that last.** Users stay connected for up to seven days, through lost connections, reloads and
  restarts. App and wallet can be on the same phone.
- **Several transactions with one approval**, such as an approval and a swap, with wallets that support it. All others
  are asked for one after the other.
- **Signing in**, so that your own server knows whose account it is. With wallets that support it, in the same step.
- **An account window** with the ENS name, the balance, the tokens and their value in dollars, a form to send them,
  a choice of networks and accounts, and the transactions of the user. No indexing service is needed.
- **[Themes](packages/react#themes)** that users choose in the windows, if your app does not decide on the look.
- **Self-hosting.** The relay is a single small process. Give it a Redis if you want to run several.

## Packages

| Package                              | For                                                           |
| ------------------------------------ | ------------------------------------------------------------- |
| [`@jabat/core`](packages/core)       | Apps and wallets, in any JavaScript runtime with `WebSocket`  |
| [`@jabat/react`](packages/react)     | React apps: hook, connect button and modal                    |
| [`@jabat/vanilla`](packages/vanilla) | Any other website: the same button and windows, without React |
| [`@jabat/wagmi`](packages/wagmi)     | Apps that use wagmi: connector                                |
| [`@jabat/passkey`](packages/passkey) | Wallets in the browser that open with a fingerprint           |
| [`@jabat/relay`](packages/relay)     | Running a relay                                               |

All of them are ES modules, for browsers, bundlers and Node.js 22.12 or later, where `require()` loads them as
well. For a page without a build, `@jabat/vanilla` has a file for a script tag.

Install the one you need from [npm](https://www.npmjs.com/org/jabat), for example for React:

```bash
npm install @jabat/react
```

Apps also need a relay. Start one on your computer to try things out, and
[run your own](packages/relay) for your users:

```bash
npx @jabat/relay
```

## No API key

Jabat asks for no API key, project id or account, in any of its packages. There is no company in between, so there is
nothing to sign up for. All it needs from an app are addresses:

- **Of a relay**, in `relayUrl`. It is the one that you started above, or run for your users. It asks for no key either.
- **Of an RPC endpoint for each network**, in `rpcUrl`. This is optional. Without one, users can still connect, sign,
  and approve what your app sends, but see no balance, tokens or names. Any endpoint will do, such as your own node or a
  public one.

Some RPC providers put a key of theirs into the address. That key is between you and them, and Jabat does not need it.
If you use one, everyone who opens your page can read it, so let the provider limit it to your domain.

Only one optional feature needs an account with someone else: if your
[fingerprint wallet](packages/passkey#set-up-google-drive) keeps copies in Google Drive, Google wants an OAuth client id.
It is not a secret, and the wallet works without it.

## Try the demo

Online at **[jabat.kevincode.space/demo](https://jabat.kevincode.space/demo)**, with your fingerprint, a phone or a
browser extension. Or run it yourself. You need Node.js 22.18 or later and [pnpm](https://pnpm.io).

```bash
pnpm install
```

```bash
pnpm demo
```

This starts a relay, an example app and a demo wallet. Open both pages, copy the link from the
app's connect window, and paste it into the wallet.

## Use it in a React app

```tsx
import { ConnectButton, JabatProvider, useJabat } from "@jabat/react";
import "@jabat/react/styles.css";

const config = {
  relayUrl: "wss://relay.example.com",
  metadata: { name: "My app", url: "https://app.example.com" },
  chains: ["eip155:1"],
};

export function App() {
  return (
    <JabatProvider config={config}>
      <ConnectButton />
      <Account />
    </JabatProvider>
  );
}

function Account() {
  const { address } = useJabat();
  return address && <p>{address}</p>;
}
```

With wagmi, add the connector from [`@jabat/wagmi`](packages/wagmi). On any other website, use
[`@jabat/vanilla`](packages/vanilla). For an interface of your own, use `createPairing` from
[`@jabat/core`](packages/core), and `createEthereumProvider` for viem or ethers.

## Add it to a wallet

Read [docs/WALLETS.md](docs/WALLETS.md). Wallets that are not written in JavaScript can implement
[docs/PROTOCOL.md](docs/PROTOCOL.md) and check themselves against
[docs/test-vectors.json](docs/test-vectors.json).

## Not there yet

- An independent security audit.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). Report vulnerabilities as described in
[SECURITY.md](SECURITY.md), not in a public issue.

## License

[MIT](LICENSE). The names and logos of wallets belong to their owners. They are here only to help
people recognise their wallet, and do not mean that anyone endorses Jabat.
