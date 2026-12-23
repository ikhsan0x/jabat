# @jabat/passkey

Crypto wallets that open with a fingerprint, for [Jabat](https://github.com/ikhsan0x/jabat) and any other
wallet that runs in a browser. Experimental and not audited. Do not use it to protect real funds yet.

```bash
npm install @jabat/passkey
```

- **No password and no app.** The user's fingerprint, face or screen lock opens the wallet.
- **Backup in the user's own Google Drive**, encrypted, so that Google cannot open it.
- **A recovery phrase** (BIP-39) that works without either, and in other wallets.
- **Several passkeys** for one wallet, from different devices, password managers or domains.

## How it works

The wallet's secret is random. A [passkey](https://passkeys.dev) derives a key through the
[PRF extension](https://w3c.github.io/webauthn/#prf-extension), and that key encrypts the secret. The result
is a **vault**: plain JSON that is useless without the passkey, and can be stored anywhere.

| What    | Where                                                              |
| ------- | ------------------------------------------------------------------ |
| Passkey | The user's password manager, which syncs it to their other devices |
| Vault   | This browser, and the user's Google Drive                          |
| Secret  | In memory, for as long as it takes to sign                         |

To open the wallet on a new phone, the user needs the passkey and the vault. With Google, both come with
their account.

## Create a wallet

```ts
import { createVault, googleDrive, newSecret } from "@jabat/passkey";

const drive = googleDrive({ clientId: "1234.apps.googleusercontent.com" });

// Opens a window, so call it from a click.
await drive.connect();

const [existing] = await drive.load();
if (!existing) {
  const secret = newSecret();
  const vault = await createVault(secret, { appName: "My wallet", userName: "Main wallet" });
  localStorage.setItem("vault", JSON.stringify(await drive.save(vault)));
}
```

The browser asks the user twice: to save the passkey, and to use it. Only the second shows that the passkey
can open the wallet again.

Always look in the cloud first, as above. Otherwise people who come back end up with a second wallet.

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

## Do not let people lose their wallet

A wallet is lost when all copies of the vault, or all of its passkeys, are gone. Safari deletes what a
website stored after a week without a visit, so a vault that is only in the browser is not safe. Remind
people until they have a backup.

- `drive.save(vault)` stores the vault, and resolves only when Google Drive really has it.
- `toRecoveryPhrase(secret)` returns twelve words, and `fromRecoveryPhrase(words)` turns them back. This is the
  only way back for someone who loses their Google account, because the passkey and the vault go with it.
- `addPasskey(vault, secret, options)` adds a passkey of another device or password manager. Save the vault
  it returns.
- `isSynced` of a passkey tells whether other devices of the user have it too.

`removePasskey` makes a vault forget a passkey, but someone could have copied the vault before. If a passkey
may be in the wrong hands, move the funds to a new wallet.

## Your domain

A passkey belongs to the domain it was made on. Choose one that you will keep, and that only the wallet
uses: every script on it could ask for the passkey.

You can still move. Until everyone has moved, the old domain has to serve this file at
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

- The vault comes from Google Drive if both domains use the same client id. For people without a backup, let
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
