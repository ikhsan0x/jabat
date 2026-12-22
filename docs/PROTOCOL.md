# Jabat protocol, version 1

Status: experimental. It can change without notice until the first stable release.

An **app** and a **wallet** exchange encrypted messages through a **relay**. The relay forwards
them by topic and cannot read them. All text is UTF-8, all binary values are lowercase hex, and all
messages are JSON objects. Receivers ignore fields they do not know.

## Overview

```
App                               Relay                              Wallet
 | subscribe(topic) ---------------> |                                  |
 |                                   |                                  |
 | ============ pairing URI, by QR code or deep link =================> |
 |                                   | <--------------- subscribe(topic) |
 | <-------------------------------- | <--------- hello + its public key |
 | proposal -----------------------> | -------------------------------> |
 |                                   |                  the user decides |
 | <-------------------------------- | <--------------- approve / reject |
 | request ------------------------> | -------------------------------> |
 | <-------------------------------- | <----------------- result / error |
```

## Pairing URI

```
jabat:<topic>@1?relay=<url>&key=<public key>
```

- `topic`: 32 random bytes.
- `1`: the protocol version. Refuse any other.
- `relay`: the percent-encoded relay URL. It must use `wss:`. `ws:` is allowed only for
  `localhost`, `127.0.0.1` and `[::1]`.
- `key`: the app's X25519 public key.

The app creates a new topic and key pair for every pairing. **The URI is a secret**: whoever sees it
first can take the wallet's place.

## Keys

The wallet creates a new X25519 key pair for every pairing. Both sides then compute:

```
shared = X25519(own secret key, peer public key)
output = HKDF-SHA256(
  ikm  = shared,
  salt = topic (32 bytes),
  info = "jabat/1 channel" || app public key || wallet public key,
  length = 64
)
app-to-wallet key = output[0..32]
wallet-to-app key = output[32..64]
```

Refuse a peer public key that makes `shared` all zeros.

## Envelopes

Each payload that goes through the relay is an envelope:

```json
{ "seq": 0, "box": "<hex>", "key": "<hex>" }
```

- `seq`: starts at 0 for each direction and grows by one with each message.
- `box`: `nonce || ciphertext`, from XChaCha20-Poly1305 with a random 24-byte nonce and the key of
  this direction. The associated data is the text `jabat/1|<topic>|<seq>`.
- `key`: the wallet's public key. Present only in its first message.

A receiver drops an envelope, without an answer, when it does not decrypt or when its `seq` is not
greater than that of the last envelope that did. Dropping is silent because the relay, or anyone who
knows the topic, can send garbage.

## Messages

The decrypted content of a box. Chains are
[CAIP-2](https://chainagnostic.org/CAIPs/caip-2) ids and accounts are
[CAIP-10](https://chainagnostic.org/CAIPs/caip-10) ids.

| `type`       | From   | Other fields                                                            |
| ------------ | ------ | ----------------------------------------------------------------------- |
| `hello`      | wallet |                                                                         |
| `proposal`   | app    | `metadata` (`name`, `url`, optional `description` and `icon`), `chains` |
| `approve`    | wallet | `accounts`, at least one, all on proposed chains                        |
| `reject`     | wallet |                                                                         |
| `request`    | app    | `id`, `chainId`, `method`, optional `params`                            |
| `result`     | wallet | `id`, `result`                                                          |
| `error`      | wallet | `id`, `code`, `message`                                                 |
| `disconnect` | either |                                                                         |

- The app accepts the first valid `hello` for a topic and ignores later ones.
- `id` is an integer that is unique among the app's requests. Answers can arrive in any order.
- The wallet answers a request for a chain it did not approve with error 4100, and one that the user
  declined with 4001.
- After `reject` or `disconnect`, both sides close their connection.

## Relay frames

Clients talk to the relay in WebSocket text frames.

| Client sends                                      | Relay answers    |
| ------------------------------------------------- | ---------------- |
| `{ "type": "subscribe", "id", "topic" }`          | `ack` or `error` |
| `{ "type": "publish", "id", "topic", "payload" }` | `ack` or `error` |

| Relay sends                                 | When                                                      |
| ------------------------------------------- | --------------------------------------------------------- |
| `{ "type": "ack", "id" }`                   | The frame with this `id` was handled                      |
| `{ "type": "error", "id", "code" }`         | It was refused. `id` is `null` if it could not be read    |
| `{ "type": "message", "topic", "payload" }` | Another subscriber published                              |
| `{ "type": "peer_left", "topic" }`          | The other subscribers are gone, and only this one remains |

Error codes: `invalid_frame`, `too_many_topics`, `not_subscribed` (publish before subscribe) and
`peer_offline` (nobody else is subscribed). The relay stores nothing, so a message to an absent peer
is lost.

When its peer leaves, the remaining side ends the session.

## Security

**Protected against a hostile relay:** reading, forging, changing, replaying, reordering or
reflecting messages, and taking the place of either peer.

**Not protected:**

- **Phishing.** The proposal's `metadata` is whatever the app claims. A wallet must show it as
  unverified. Anyone can also show their own QR code on a website that imitates another.
- **A leaked URI.** See above.
- **Metadata.** The relay sees IP addresses, topics, timing and message sizes.
- **Availability.** The relay can drop messages or connections.
- **A malicious URI's relay.** The wallet connects to the relay that the URI names, which reveals its
  IP address to that server.

## Test vectors

[test-vectors.json](test-vectors.json) holds fixed keys, the values derived from them, and envelopes
to decrypt in the listed order. The tests of `@jabat/core` check them too.
