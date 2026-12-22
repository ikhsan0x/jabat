# @jabat/react

React bindings for [Jabat](../../README.md). Experimental and not audited.

- `JabatProvider` holds the connection. It reads `config` once, when it mounts.
- `useJabat()` returns `status`, `session`, `accounts`, `uri`, `wallets` and `error`, and the
  functions `connect`, `cancel` and `disconnect`.
- `ConnectButton` opens the modal, or shows the connected account.
- `ConnectModal` is the modal alone, for use with your own button.

Import `@jabat/react/styles.css` for the default look, and override its variables to match your app:

```css
:root {
  --jabat-accent: #0f5bd7;
  --jabat-accent-text: #ffffff;
  --jabat-radius: 8px;
}
```

To build your own interface, call `connect()` and render `uri` as a QR code, or call
`connect(wallet)` with one of the `wallets`.
