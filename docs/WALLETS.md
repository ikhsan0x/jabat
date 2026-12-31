# Adding Jabat to a wallet

Jabat is experimental and not audited. Do not ship it to users with real funds yet.

## Which way to go

| Your wallet                       | What to do                                                                                                                                                                                                                                                   |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Browser extension                 | Announce yourself through [EIP-6963](https://eips.ethereum.org/EIPS/eip-6963) for Ethereum, or the [Wallet Standard](https://github.com/wallet-standard/wallet-standard) for Solana, and Jabat apps find you. For pairing by link as well, use `@jabat/core` |
| Web or desktop with JavaScript    | Use `@jabat/core`                                                                                                                                                                                                                                            |
| React Native                      | Use `@jabat/core`, and load a `crypto.getRandomValues` polyfill first. Not tested yet                                                                                                                                                                        |
| Flutter, Swift, Kotlin and others | Implement [PROTOCOL.md](PROTOCOL.md) and check it against [test-vectors.json](test-vectors.json)                                                                                                                                                             |

## With `@jabat/core`

```ts
import { openPairing, RpcError, RpcErrorCode, type WalletRequest } from "@jabat/core";

// 1. The user scanned a QR code or followed a jabat: link.
const proposal = await openPairing(uri);

// 2. Show who is asking, and let the user decide.
const isApproved = await askToConnect(proposal.metadata, proposal.chains);
if (!isApproved) {
  await proposal.reject();
  return;
}

// 3. Share accounts, and answer requests from then on.
const options = {
  onRequest: async ({ chainId, method, params }: WalletRequest) => {
    if (method !== "personal_sign") {
      throw new RpcError(4200, `Unsupported method: ${method}`);
    }
    if (!(await askToSign(chainId, params))) {
      throw new RpcError(RpcErrorCode.UserRejected, "The user declined");
    }
    return sign(chainId, params);
  },
  // Called at once, and again whenever there is something new to store.
  onChange: (saved: string) => secureStorage.set("jabat-session", saved),
};
const session = await proposal.approve({
  accounts: ["eip155:1:0x1111111111111111111111111111111111111111"],
  ...options,
});

// 4. Forget it when it is over. A lost connection does not count.
session.onDisconnect(() => secureStorage.delete("jabat-session"));
```

After `approve`, tell the user to go back to the app if it is on the same phone.

## Signing in at the same time

Many apps ask the user to sign a message right after connecting, to prove to their server that the account is
theirs. Do both in one step, so that nobody has to approve twice:

```ts
import { createSignInMessage } from "@jabat/core";

const account = "eip155:1:0x1111111111111111111111111111111111111111";
let signIn;
if (proposal.signIn && proposal.signIn.domain === new URL(proposal.metadata.url).host) {
  // Show it before you ask: "You also sign in to app.example.com".
  const message = createSignInMessage({ ...proposal.signIn, account });
  signIn = { message, signature: await signMessage(account, message) };
}
const signedIn = await proposal.approve({ accounts: [account], signIn, ...options });
```

- **Sign with the account that the user chose.** The app starts with that one.
- **Leave it out if the domain is another one**, or if the user does not want it. The connection works without it,
  and the app asks again if it needs to.
- `signMessage` is what you do for `personal_sign`, or for `solana_signMessage` on a Solana chain.

## Several transactions at once

Apps can send a batch of calls with `wallet_sendCalls` ([ERC-5792](https://eips.ethereum.org/EIPS/eip-5792)), such as an
approval and a swap. Say that you support it when you approve, by chain id in hex:

```ts
const approved = await proposal.approve({
  accounts,
  capabilities: { "0x1": { atomic: { status: "unsupported" } } },
  ...options,
});
```

The status is `supported` if you turn a batch into one transaction, and `unsupported` if you send one after the other.
The app remembers it, and answers `wallet_getCapabilities` itself, because your wallet may be closed by then. If you
leave it out, the app sends one `eth_sendTransaction` after the other.

- **Show every call**, and what it does, before the user approves them all.
- **Refuse with code 5760** if `atomicRequired` is `true` and you cannot promise all or nothing.
- **Make the id from the hashes**, with `{ id: createCallsId(chainId, hashes) }`, and `null` for each call that was not
  sent. The app can then follow the batch without your wallet. Otherwise it has to ask you with
  `wallet_getCallsStatus`, and only extensions are asked.
- **Stop at the first that fails.** The rest may depend on it.

## Coming back to a session

A session lasts up to seven days. Pick it up again whenever your wallet starts:

```ts
import { JabatError, resumeWalletSession } from "@jabat/core";

const saved = await secureStorage.get("jabat-session");
if (saved) {
  try {
    const session = resumeWalletSession(saved, options);
    session.onDisconnect(() => secureStorage.delete("jabat-session"));
  } catch (error) {
    // Too old, or damaged.
    if (error instanceof JabatError) await secureStorage.delete("jabat-session");
    else throw error;
  }
}
```

- **On a phone**, call `session.reconnect()` when your app returns to the foreground. The system cuts its
  connection in the background, and requests made in the meantime wait at the relay for up to five minutes.
- **Resume a session once at a time.** Two running copies would both show each request.
- **Keep what `onChange` gives you up to date.** It lists the requests that the user has already seen. With
  an old copy, a request could appear a second time.

[The demo wallet](../examples/react-app/src/wallet.tsx) is a complete example.

## Notifications

A request waits at the relay for five minutes, so a wallet that is closed should be woken up. Give the session
a URL of your own push service that identifies the device:

```ts
const pushUrl = "https://push.wallet.example/devices/5f1c9a0e";

const woken = await proposal.approve({ accounts, ...options, pushUrl });
```

Pass the same `pushUrl` to `resumeWalletSession`. When a message waits and your wallet does not answer, the
relay sends an empty POST request to the URL. Your service then sends a push message through Apple or Google.
Show something general, such as "A request is waiting", because nobody but your wallet knows the details. When
the user opens it, resume the session, and the request arrives.

The operator of the relay has to allow your host. If they do not, everything works as without `pushUrl`. The
app chooses the relay, so treat notifications as a convenience.

## A wallet in the browser

Apps can offer your wallet in the connect window, next to the QR code, if it runs on a website. With
[`@jabat/passkey`](../packages/passkey/README.md) it can open with a fingerprint and needs no installation. The app
sets `passkeyWallet` in its config to the address of your page, and Jabat opens that page in a small window
with one of these after the `#`:

| After the `#`                  | What to do                                                                                                                                                    |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `jabat:…`                      | Open the pairing URI, let the user open or create their wallet, and show the proposal                                                                         |
| `request`                      | The app is waiting for an answer. Resume the session, and show the request when it arrives. If your window is open already, Jabat only brings it to the front |
| `backup`, `phrase`, `passkeys` | Show the page for the backup, the recovery phrase or the passkeys                                                                                             |

- **Listen for `hashchange` too.** The window may be open already. Clear the address once you have read it.
- **Wait for `session.idle()` before you close the window.** Then the relay has the answer.
- **Let go of the session while your page is hidden**, with `session.close()`, unless a request is open. Otherwise
  a forgotten tab receives the request that the window in front is waiting for.
- **Use a domain of your own** that runs no other scripts, and forbid framing with `frame-ancestors 'none'`.

The [example](../examples/react-app/src/passkey) does all of this.

## Keep your users safe

- **Treat `metadata` as a claim.** Show the app's name and URL as unverified, next to a question the user can
  answer: "Is this the address in your browser?" Do not show a check mark. The protocol explains
  [why nothing can vouch for an app](PROTOCOL.md#why-there-is-no-verified-badge).
- **Say what a signature does.** Decode transactions and typed data, show who gets what, and warn about
  unlimited approvals. This protects people even when they are on the wrong website.
- **Compare the domain in what they sign.** Sign-in messages ([EIP-4361](https://eips.ethereum.org/EIPS/eip-4361))
  name the website they are for. Warn if it is not the one in `metadata.url`: someone may be signing in to
  another website in your user's name.
- **Know the bad ones.** A list of reported phishing sites catches what the user does not.
- **Ask for every signature.** `onRequest` runs for whatever the app sends. Never sign from it without
  showing the user what they sign.
- **Share an address only on chains where the key works.** On Kisinode (`eip155:5474`), addresses come from
  post-quantum keys. The address of an Ethereum key looks right there, but nobody can use it, so leave that chain out
  of `accounts` unless your wallet has such keys.
- **List the methods you support** and refuse all others with code 4200.
- **Check `params` yourself.** Jabat checks the envelope, not the content of a request. In particular,
  check that the address in it is one you shared.
- **Never log the pairing URI or a saved session.** Both contain secrets. Store sessions where you keep
  other secrets, such as the Keychain or the Keystore, and not in plain files.

## Known limits

- Without notifications, a wallet that is closed learns of a request when the user opens it.
- A request that was on screen when the wallet was closed does not come back, so that nothing can be signed
  twice by accident. The app reports a timeout, and the user can start again.
- Not tested on iOS or Android yet.
