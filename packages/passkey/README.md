# @jabat/passkey

Crypto wallets that open with a fingerprint, for [Jabat](https://github.com/ikhsan0x/jabat) and any other
wallet that runs in a browser. Experimental and not audited. Do not use it to protect real funds yet.

```bash
npm install @jabat/passkey
```

- **No password and no app.** The user's fingerprint, face or screen lock opens the wallet.
- **No backup to take care of.** The wallet comes from the passkey, and password managers such as Google's and
  Apple's bring passkeys to all of the user's devices.
- **A recovery phrase** (BIP-39) that works without the passkey, and in other wallets.
- **Several passkeys** for one wallet, from different devices, password managers or domains, with an encrypted copy in
  the user's own Google Drive.

## Create a wallet

```ts
import { createWallet } from "@jabat/passkey";

// Asks the browser for a passkey, so call it from a click.
const { vault, secret } = await createWallet({ appName: "My wallet", userName: "Main wallet" });
localStorage.setItem("vault", JSON.stringify(vault));
secret.fill(0);
```

The browser asks the user twice: to save the passkey, and to use it. Only the second shows that the passkey gives
the wallet back.

## Open it

```ts
import { openVault, parseVault, toRecoveryPhrase } from "@jabat/passkey";
import { mnemonicToAccount } from "viem/accounts";

const secret = await openVault(parseVault(localStorage.getItem("vault") ?? ""));
const account = mnemonicToAccount(toRecoveryPhrase(secret));
const signature = await account.signMessage({ message: "Hello" });
secret.fill(0);
```

Do this for every signature, instead of keeping the secret around. The fingerprint then belongs to the
decision to sign, and a script that gets into the page finds nothing.

## Bring it back on another device

```ts
import { restoreWallet } from "@jabat/passkey";

const { vault, secret } = await restoreWallet();
localStorage.setItem("vault", JSON.stringify(vault));
secret.fill(0);
```

The user chooses their passkey, and the same wallet is there again. Offer this next to the button for a new wallet,
or people who come back end up with a second one.

## How it works

A [passkey](https://passkeys.dev) derives a key through the
[PRF extension](https://w3c.github.io/webauthn/#prf-extension). It is the same every time, and nothing else can compute
it.

1. `createWallet` works out the wallet's **secret** from that key and from 64 random bytes, which it stores in the
   passkey as the user id. So the passkey alone is enough to work it out again.
2. It encrypts the secret with a second key from the same passkey. The result is a **vault**: plain JSON that is
   useless without a passkey, and can be stored anywhere. The browser keeps it to know which passkey to ask for.

| What    | Where                                                              |
| ------- | ------------------------------------------------------------------ |
| Passkey | The user's password manager, which syncs it to their other devices |
| Vault   | This browser. A copy in the cloud is optional                      |
| Secret  | In memory, for as long as it takes to sign                         |

## Do not let people lose their wallet

- **Look at `isSynced`** of the passkey in `vault.passkeys`. If it is `false`, as with Windows Hello, the passkey exists
  only on this device, and is no backup.
- **Offer the recovery phrase.** `toRecoveryPhrase(secret)` returns twelve words, and `fromRecoveryPhrase(words)`
  turns them back. They are the only way back for someone who deletes the passkey, or loses the Google or Apple account
  that keeps it.
- **Say that the account matters.** Whoever can use the passkeys of that account can take the wallet.

`canRestore` tells which passkey of a vault can bring the wallet back alone. There is at most one.

## Several passkeys, or a wallet that exists already

A passkey can also open a wallet that it did not make. It then needs the vault, so keep a copy of that somewhere:

```ts
import { addPasskey, createVault, fromRecoveryPhrase, googleDrive } from "@jabat/passkey";

const drive = googleDrive({ clientId: "1234.apps.googleusercontent.com" });
const names = { appName: "My wallet", userName: "Main wallet" };

// A second passkey, such as one of another password manager.
const both = await addPasskey(vault, secret, names);

// Or a passkey for a wallet that the user brings along.
const imported = await createVault(fromRecoveryPhrase(words), names);

// Opens a window, so call it from a click.
await drive.connect();
localStorage.setItem("vault", JSON.stringify(await drive.save(both)));
```

- `drive.save(vault)` encrypts nothing itself, because a vault is encrypted already. It resolves only when Google Drive
  really has it. `drive.load()` returns the vaults in the account, for `openVault`.
- `restoreWallet` fails with the code `needs_backup` if the user chooses such a passkey. Look in the cloud then.
- Safari deletes what a website stored after a week without a visit. A vault that is only in the browser is not safe,
  unless its first passkey can restore the wallet.
- `removePasskey` makes a vault forget a passkey, but someone could have copied the vault before, and the passkey that
  made the wallet can always bring it back. If a passkey may be in the wrong hands, move the funds to a new wallet.

## Your domain

A passkey belongs to the domain it was made on. Choose one that you will keep, and that only the wallet
uses: every script on it could ask for the passkey.

You can still move, but a passkey of the new domain opens the wallet only together with its vault. So people then need
a copy in the cloud, or their recovery phrase. Until everyone has moved, the old domain has to serve this file at
`/.well-known/webauthn`, with the content type `application/json`:

```json
{ "origins": ["https://wallet.new-domain.example"] }
```

On the new domain, `openVault` then uses the old passkey. Give the vault one of its own right away, and the
old domain is not needed for this wallet any more:

```ts
import { addPasskey, hasPasskeyFor, openVault } from "@jabat/passkey";

const secret = await openVault(vault);
if (!hasPasskeyFor(vault)) {
  const moved = await addPasskey(vault, secret, { appName: "My wallet", userName: "Main wallet" });
  localStorage.setItem("vault", JSON.stringify(await drive.save(moved)));
}
```

- The vault comes from Google Drive if both domains use the same client id. For people without a copy there, let
  the old domain link to `moveUrl(vault, "https://wallet.new-domain.example")`, and call `takeMovedVault()` on the
  new one.
- Chrome, Edge and Safari support this. In a browser that does not, `openVault` fails with the code
  `wrong_domain`, and the user needs their recovery phrase.
- Keep the old domain registered, even when it is no longer used. Whoever owns it can ask for its passkeys.

## Set up Google Drive

1. Create a project in the [Google Cloud console](https://console.cloud.google.com), and enable the Google
   Drive API.
2. Configure the consent screen, with the scope `https://www.googleapis.com/auth/drive.appdata`. It gives access to
   a hidden folder of your app and nothing else, and Google does not count it as sensitive.
3. Create an OAuth client id for a web application. Add the address of your wallet's page as an authorized
   redirect URI. It has to match exactly.
4. Call `completeGoogleSignIn()` first thing on that page, and show nothing if it returns `true`.
5. If you have a content security policy, allow `https://www.googleapis.com` in `connect-src`.

Until you publish the consent screen, only the test users that you list there can sign in. The folder is
deleted when a user removes your app from their Google Drive.

For another cloud, implement the `CloudBackup` interface.

## Where it works

| Passkeys from                                     | Work                                       |
| ------------------------------------------------- | ------------------------------------------ |
| Google Password Manager, on Android and in Chrome | Yes                                        |
| Apple Passwords                                   | From iOS 18.4 and macOS 15                 |
| Windows Hello                                     | With the updates of February 2026 or later |
| Security keys                                     | If they support `hmac-secret`              |

Everything else fails with the code `unsupported`, before a wallet depends on it. This table comes from what
[others have measured](https://www.corbado.com/blog/passkeys-prf-webauthn). Jabat itself was tested in Chromium
with a virtual authenticator, not with real devices yet.

## Errors

Functions reject with a `PasskeyError`, whose `code` is one of:

| Code                              | Meaning                                                                 |
| --------------------------------- | ----------------------------------------------------------------------- |
| `cancelled`                       | The user closed the window, took too long, or does not have the passkey |
| `unsupported`                     | The device or password manager cannot derive keys                       |
| `wrong_domain`                    | The passkeys belong to a domain that does not list this one             |
| `already_added`                   | The device has a passkey for this wallet already                        |
| `invalid_vault`, `invalid_phrase` | The backup or the phrase is damaged                                     |
| `cloud_denied`, `cloud_error`     | The user did not allow the access, or the cloud failed                  |
