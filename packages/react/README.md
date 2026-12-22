# @jabat/react

React bindings for [Jabat](https://github.com/ikhsan0x/jabat). Experimental and not audited.

- `JabatProvider` holds the connection. It reads `config` once, when it mounts.
- `useJabat()` returns `status`, `session`, `accounts`, `uri`, `wallets` and `error`, and the
  functions `connect`, `cancel` and `disconnect`.
- `ConnectButton` opens the modal, or shows the connected account.
- `ConnectModal` is the modal alone, for use with your own button.

The modal lists, in this order:

1. **Phone wallet**: pairing by QR code or link.
2. **Installed**: every extension that announces itself, known to Jabat or not. That is EIP-6963 for
   `eip155` chains, where `window.ethereum` stands in if none does, and the Wallet Standard for `solana`
   chains.
3. **More wallets**: well-known extensions to install, for apps with an `eip155` chain. They load only
   when the modal opens.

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
`connect(wallet)` with one of the `wallets`.
