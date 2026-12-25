---

"@jabat/passkey": minor
"@jabat/react": patch
---

`createWallet` makes a wallet from a passkey, and `restoreWallet` brings it back on every device that has the passkey. It
needs no Google Drive and no other backup. Vaults from version 0.1 still open, and `createVault` is still there for
wallets that exist already.
