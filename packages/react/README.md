# @jabat/react

React bindings for [Jabat](https://github.com/ikhsan0x/jabat). Experimental and not audited.

- `JabatProvider` holds the connection. It reads `config` once, when it mounts.
- `useJabat()` returns `status`, `session`, `accounts`, `uri`, `wallets` and `error`, and the
  functions `connect`, `cancel` and `disconnect`. With a [fingerprint wallet](#a-wallet-that-opens-with-a-fingerprint),
  it also returns `passkeyWallet`, `walletWindow` and `openPasskeyWallet`.
- `ConnectButton` opens the modal, or shows the connected account.
- `ConnectModal` is the modal alone, for use with your own button.

The modal lists, in this order:

1. **Fingerprint or face**: your own wallet, if you set `passkeyWallet`.
2. **Phone wallet**: pairing by QR code or link.
3. **Installed**: every extension that announces itself, known to Jabat or not. That is EIP-6963 for
   `eip155` chains, where `window.ethereum` stands in if none does, and the Wallet Standard for `solana`
   chains.
4. **Open in an app**, on phones: wallets whose app has a browser of its own, such as MetaMask, Phantom and
   Coinbase Wallet. The page opens again in there, where the wallet works like an extension. Only the
   address up to the path goes along, because the rest could be private.
5. **More wallets**: other well-known wallets to install.

The last two are for apps with an `eip155` chain, and load only when the modal opens.

## A wallet that opens with a fingerprint

People without a wallet can get one while they connect, if you offer a wallet made with
[`@jabat/passkey`](https://github.com/ikhsan0x/jabat/tree/main/packages/passkey):

```tsx
const config = {
  relayUrl: "wss://relay.example.com",
  metadata: { name: "My app", url: "https://app.example.com" },
  chains: ["eip155:1"],
  passkeyWallet: { name: "My wallet", url: "https://wallet.example.com" },
};
```

The wallet runs on a website of its own, and Jabat opens its window when it is needed: to connect, and for
every request. Once connected, the account window leads to the backup, the recovery phrase and the passkeys.
All of that happens in the wallet, so your app never sees a key.

Browsers open windows only right after a click. Call `session.request` directly from one. If the window is
blocked anyway, `ConnectButton` asks the user to click once more. Without it, watch for `walletWindow` being
`blocked`, and call `openPasskeyWallet()` from a button.

## Staying connected

`JabatProvider` remembers the connection in `localStorage` and restores it after a reload, for up to seven
days. Tabs of the same site share it. Extension wallets come back without asking the user again.

Set `storage` in your `config` to use something else, such as `sessionStorage`, or to `null` to forget the
connection with the page. The stored value contains the key of the session, so a script that runs in your
page could send requests with it. The user still has to approve each one in the wallet.

## Styling

Import `@jabat/react/styles.css` for the default look, and override its variables to match your app:

```css
:root {
  --jabat-accent: #0f5bd7;
  --jabat-accent-text: #ffffff;
  --jabat-radius: 8px;
}
```

The modal is light unless your page says otherwise. To allow dark mode, set
[`color-scheme`](https://developer.mozilla.org/docs/Web/CSS/color-scheme) on your page, for example
`:root { color-scheme: light dark; }`.

To build your own interface, call `connect()` and render `uri` as a QR code, or call
`connect(wallet)` with one of the `wallets`, or `connect("passkey")`.
