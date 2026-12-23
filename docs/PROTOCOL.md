# Jabat protocol, version 1

Status: experimental. It can change without notice until the first stable release.

An **app** and a **wallet** exchange encrypted messages through a **relay**. The relay delivers them by
topic and cannot read them. It keeps a message for a while when the receiver is away, because an app
and a wallet on the same phone are rarely awake together.

All text is UTF-8, all binary values are lowercase hex, and all messages are JSON objects. Receivers
ignore fields and messages they do not know.

## Overview

```
App                               Relay                              Wallet
 | proposal -----------------------> | (kept)                           |
 |                                   |                                  |
 | ============ pairing URI, by QR code or deep link =================> |
 |                                   | -------------------- proposal -> |
 |                                   |                 the user decides |
 | <--------------------------------- <--------------- approve / reject |
 |                                                                      |
 | ===== both derive the session, and leave the topics of the pairing = |
 |                                                                      |
 | ready --------------------------> | -------------------------------> |
 | request ------------------------> | -------------------------------> |
 | <--------------------------------- <----------------- result / error |
```

A **pairing** happens once and takes minutes. A **session** lasts for days and survives lost
connections and restarts of either side.

## Pairing URI

```
jabat:<secret>@1?relay=<url>
```

- `secret`: 32 random bytes, new for every pairing.
- `1`: the protocol version. Refuse any other.
- `relay`: the percent-encoded relay URL. It must use `wss:`. `ws:` is allowed only for
  `localhost`, `127.0.0.1` and `[::1]`.

**The URI is a secret** until the pairing is over: whoever sees it can answer in the wallet's place.
Afterwards it is useless.

## Keys

Each side of a pairing or a session has an inbox, which is a topic at the relay, and each direction has
its own key. All four values come from one secret:

```
output = HKDF-SHA256(ikm = secret, salt = empty, info, length = 128)

app inbox         = output[0..32]
wallet inbox      = output[32..64]
app-to-wallet key = output[64..96]
wallet-to-app key = output[96..128]
```

For a pairing, `secret` is the one in the URI and `info` is `jabat/1 pairing`. For a session, `info` is
`jabat/1 link` and `secret` comes from an X25519 exchange. Both sides create a new key pair for every
pairing, and send the public keys in `proposal` and `approve`:

```
shared = X25519(own secret key, peer public key)
session secret = HKDF-SHA256(
  ikm  = shared,
  salt = secret of the pairing,
  info = "jabat/1 session" || app public key || wallet public key,
  length = 32
)
```

Refuse a peer public key that makes `shared` all zeros.

## Encryption

A message travels as hex text of `nonce || ciphertext`, from XChaCha20-Poly1305 with a random 24-byte
nonce and the key of its direction. The associated data is the text `jabat/1|<topic>`, where the topic is
the inbox it is sent to, in hex.

Drop anything that does not decrypt, without an answer. The relay, or anyone who knows a topic, can send
garbage.

## Messages of a pairing

Chains are [CAIP-2](https://chainagnostic.org/CAIPs/caip-2) ids and accounts are
[CAIP-10](https://chainagnostic.org/CAIPs/caip-10) ids.

| `type`     | From   | Other fields                                                                                                                |
| ---------- | ------ | --------------------------------------------------------------------------------------------------------------------------- |
| `proposal` | app    | `publicKey`, `metadata` (`name`, `url`, optional `description` and `icon`), `chains`, optional `signIn`                     |
| `cancel`   | app    |                                                                                                                             |
| `approve`  | wallet | `publicKey`, `accounts` (at least one, all on proposed chains), `lifetime` in seconds, optional `signIn` and `capabilities` |
| `reject`   | wallet |                                                                                                                             |

- The app sends its `proposal` before it shows the URI. A wallet that finds no proposal in its inbox, or
  also finds a `cancel`, treats the URI as expired.
- The wallet confirms the proposal to the relay only after the user has decided, so that the URI can be
  opened again until then.
- `capabilities` is what the wallet would answer to `wallet_getCapabilities`
  ([ERC-5792](https://eips.ethereum.org/EIPS/eip-5792)): an object by chain id in hex. The app answers that request
  from it, and does not send it to the wallet. Without it, the wallet can do nothing special.
- The app takes the first `approve` or `reject`, and then sends `cancel`. That dismisses any other wallet
  that has the proposal open.

### Signing in

With `signIn`, the app asks the wallet to sign in along with connecting. Wallets may ignore it.

- In the `proposal`, it has the fields `domain`, `uri`, `nonce` and `issuedAt`, and optionally `expirationTime` and
  `statement`. The `uri` is on the `domain`, the `nonce` has 8 to 128 letters and digits, the times are in UTC
  like `2026-12-31T23:59:59.000Z`, and the `statement` is one line of ASCII.
- In the `approve`, it has the `message` and its `signature`, by one of the `accounts`.
- The message is the one of [ERC-4361](https://eips.ethereum.org/EIPS/eip-4361) for `eip155` chains, and of
  [Sign In With Solana](https://github.com/phantom/sign-in-with-solana) for `solana` chains, where `Chain ID` is
  `mainnet`, `testnet` or `devnet`. It has these fields only, in the order of that standard, with `Version: 1`.
- The signature is that of `personal_sign`, in hex with `0x`, or an Ed25519 signature in base58.
- A wallet that sees a `domain` other than the host of `metadata.url` must not sign.
- The app ignores a message that is not the one it asked for. Its server decides whether the signature is valid.

## Messages of a session

| `type`       | From   | Other fields                                 |
| ------------ | ------ | -------------------------------------------- |
| `ready`      | app    |                                              |
| `request`    | app    | `id`, `chainId`, `method`, optional `params` |
| `result`     | wallet | `id`, `result`                               |
| `error`      | wallet | `id`, `code`, `message`                      |
| `disconnect` | either |                                              |

- The app sends `ready` once, when it gets the approval. A wallet that hears nothing from the app for 24
  hours after approving forgets the session.
- `id` is 16 random bytes. Answers can arrive in any order.
- **The wallet must handle each `id` once**, for as long as the session lasts and across restarts. The
  same request can arrive again after a lost connection, or because a hostile relay repeats it. Store the
  id before showing the request to the user.
- The wallet answers a request for a chain it did not approve with error 4100, and one that the user
  declined with 4001.
- Several pages of the app can use the same session. A page ignores answers to requests it did not make,
  and does not confirm them.
- A session ends with `disconnect` from either side, or after `lifetime` seconds, counted by each side
  from the approval. The lifetime is seven days at most. The app ignores anything longer.

## Relay frames

Clients talk to the relay in WebSocket text frames. `id` is chosen by the client and repeated in the
answer.

| Client sends                                             | Relay answers                               |
| -------------------------------------------------------- | ------------------------------------------- |
| `{ "type": "subscribe", "id", "topic" }`                 | `ack`, after every message that was waiting |
| `{ "type": "publish", "id", "topic", "payload", "ttl" }` | `ack`, once it has the message              |
| `{ "type": "received", "topic", "message" }`             | Nothing. It forgets the message             |
| `{ "type": "notify", "id", "topic", "url", "ttl" }`      | `ack`, if it allows the URL. See below      |
| `{ "type": "ping", "id" }`                               | `ack`                                       |

| Relay sends                                            | When                                                   |
| ------------------------------------------------------ | ------------------------------------------------------ |
| `{ "type": "ack", "id" }`                              | The frame with this `id` was handled                   |
| `{ "type": "error", "id", "code" }`                    | It was refused. `id` is `null` if it could not be read |
| `{ "type": "message", "topic", "message", "payload" }` | There is a message. `message` is its number            |

Error codes: `invalid_frame`, `too_many_topics`, `mailbox_full` and `push_not_allowed`.

- The relay keeps a message until a subscriber of its topic confirms it with `received`, or until `ttl`
  seconds have passed. `ttl` is 24 hours at most.
- A message arrives **at least once**: it is delivered again to every new subscription until it is
  confirmed.
- A sender that loses its connection before the `ack` sends the message again.
- `@jabat/core` uses the time the user has to answer as the `ttl` of a proposal or a request, five
  minutes for answers, and 24 hours for `ready` and `disconnect`.

**Notifications.** With `notify`, a client asks to be told about messages that wait in an inbox it has
subscribed to, for `ttl` seconds, seven days at most. When a message arrives and nobody has confirmed it
within a few seconds, the relay sends a POST request without a body to the URL. The URL belongs to the
wallet's own push service, which wakes up the device. It should identify the device, and be hard to guess.

Relays accept only `https:` URLs with hosts that their operator allows, and may allow none. A client asks
again with every connection, and works without notifications if it is refused. A notification can be missing or
come without a message, so it is only a hint to connect.

A relay can refuse connections with HTTP status 429 or 503, and close them with code 1013 when a client
sends too much. Wait longer after each failed or short connection, up to 30 seconds, and add some randomness
so that clients do not all return at the same moment.

A connection can look open long after the network is gone. Treat ten seconds without an `ack` as a lost
connection, and send a `ping` when the app returns to the foreground.

## Security

**Protected against a hostile relay:** reading, forging or changing messages, returning them to their
sender, showing a request to the user twice, and taking the place of either peer.

**Not protected:**

- **Phishing.** The `metadata` is whatever the app claims. A wallet must show it as unverified. See below.
- **A URI that leaks during the pairing.** See above.
- **A stolen session secret.** Both sides store it. Whoever has it can read the messages of that session,
  also earlier ones they recorded, and can send requests. The user still has to approve each request. In a
  browser, any script that runs in the app's page can read it.
- **Traffic data.** The relay sees IP addresses, topics, timing and message sizes.
- **Availability.** The relay can drop messages or connections. A relay without Redis loses
  waiting messages when it restarts.
- **A malicious URI's relay.** The wallet connects to the relay that the URI names, which reveals its IP
  address to that server.
- **The push service.** It learns when a message waits for a device, but not from which app.

### Why there is no "verified" badge

It is tempting to let something vouch for the app's domain. None of the ways to do that would tell the truth
when it matters:

- **The relay** sees the `Origin` header that browsers send. But the app chooses the relay, so a phishing
  site can bring one that vouches for it, and any program that is not a browser can send any `Origin`.
- **A key or a file on the app's domain** does not help either. Everything a website sends to browsers can be
  copied, and a service that signs for the website signs for whoever asks.
- **A genuine QR code** can be passed on. An attacker opens the real website, shows its code on a page of
  their own, and the victim's wallet connects to the attacker's browser. Every check of the domain would
  pass.

A badge would make people trust exactly the sites that went to the trouble of faking it. So wallets should show
the domain as a claim that the user can compare with their address bar, and put their effort where it counts:
in showing what a signature does. [WALLETS.md](WALLETS.md#keep-your-users-safe) has the details.

## Test vectors

[test-vectors.json](test-vectors.json) holds fixed secrets, the values derived from them, and messages to
decrypt. The tests of `@jabat/core` check them too.
