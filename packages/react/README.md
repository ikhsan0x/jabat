# @jabat/react

The connect button and the windows of [Jabat](https://github.com/ikhsan0x/jabat) for React. Experimental and not
audited.

```bash
npm install @jabat/react
```

```tsx
import { ConnectButton, JabatProvider } from "@jabat/react";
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
    </JabatProvider>
  );
}
```

The relay is a small server that you [run yourself](https://github.com/ikhsan0x/jabat/tree/main/packages/relay). It
carries the messages between your app and phone wallets, and cannot read them.

- `JabatProvider` holds the connection. It reads `config` once, when it mounts.
- `useJabat()` returns the connection and the functions that change it, see [below](#the-hook).
- `ConnectButton` opens the modal, or shows the network and the account, see [below](#the-connected-account).
- `ConnectModal` is the modal alone, for use with your own button.

The modal to connect lists, in this order:

1. **Fingerprint or face**: your own wallet, if you set `passkeyWallet`.
2. **Kisinode**: the wallet of that network, if your app [uses it](#kisinode).
3. **Phone wallet**: pairing by QR code or link.
4. **Installed**: every extension that announces itself, known to Jabat or not. That is EIP-6963 for
   `eip155` chains, where `window.ethereum` stands in if none does, and the Wallet Standard for `solana`
   chains.
5. **Open in an app**, on phones: wallets whose app has a browser of its own, such as MetaMask, Phantom and
   Coinbase Wallet. The page opens again in there, where the wallet works like an extension. Only the
   address up to the path goes along, because the rest could be private.
6. **More wallets**: other well-known wallets to install.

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
every request. Once connected, the settings in the account window lead to the backup, the recovery phrase and
the passkeys.
All of that happens in the wallet, so your app never sees a key.

Browsers open windows only right after a click. Call `session.request` directly from one. If the window is
blocked anyway, `ConnectButton` asks the user to click once more. Without it, watch for `walletWindow` being
`blocked`, and call `openPasskeyWallet()` from a button.

## The connected account

`ConnectButton` turns into two buttons: one for the network, if your app uses several, and one for the
account. They open a window where the user can:

- see their ENS name, and the balance of the network's own currency with its value in dollars,
- see their [tokens](#tokens), and [send](#sending) any of them,
- switch the network, which an extension is asked to do as well, or to add it first,
- switch between the accounts they shared,
- receive something, with a QR code of the address,
- follow the transactions that they sent in your app, without any code of yours,
- open the explorer, look after their fingerprint wallet, and disconnect.

Hide what you do not need with `<ConnectButton showNetwork={false} showBalance={false} />`, and with
`features: { send: false }` in your config.

Jabat knows the names, icons and explorers of the popular networks. For the balance, and to find out whether
a transaction was confirmed, it needs an RPC URL from you. Whoever runs that endpoint sees the address of the
user, so Jabat does not choose one for you:

```tsx
const config = {
  relayUrl: "wss://relay.example.com",
  metadata: { name: "My app", url: "https://app.example.com" },
  chains: ["eip155:1", "eip155:777"],
  networks: {
    "eip155:1": { rpcUrl: "https://ethereum.example.com" },
    // One that Jabat does not know.
    "eip155:777": {
      name: "My network",
      symbol: "MINE",
      explorerUrl: "https://explorer.example.com",
      rpcUrl: "https://rpc.example.com",
    },
  },
};
```

The RPC URL of Ethereum, `eip155:1`, does more than the others: names come from
[ENS](https://ens.domains), and prices from the [Chainlink](https://docs.chain.link/data-feeds) feeds there, for
ETH, BNB, POL, AVAX, SOL and XDAI on every network that uses them. Set it even if your app does not use
Ethereum, or leave it out if you want neither. The endpoint then sees the address of the user on any Ethereum
network.

- A name counts only if it also points back to the address, and only if it is stored on Ethereum itself. Names
  that are kept elsewhere, such as those of `base.eth`, do not show up.
- What is on a test network has no value, so none is shown. Neither is a price that is older than a day.
- For a currency of your own, set `usdFeed` of its network to a Chainlink feed in dollars on Ethereum.

If you have a content security policy, allow the endpoints in `connect-src`.

### Tokens

With an RPC URL, Jabat also looks for tokens. It knows about a thousand popular ones on 18 networks, and asks for
all of them at once through [Multicall3](https://www.multicall3.com). That takes one request to your endpoint, when
the user opens the window. No indexing service is involved, so tokens that Jabat does not know stay hidden. That
also keeps out the worthless ones that strangers send around.

Add your own to the network. They come first, and replace what Jabat knows about them:

```tsx
networks: {
  "eip155:1": {
    rpcUrl: "https://ethereum.example.com",
    tokens: [{ address: "0x…", symbol: "MINE", name: "My token", decimals: 18 }],
  },
},
```

- Values in dollars come from the Chainlink feeds on Ethereum, for about 40 popular tokens. Set `usdFeed` for one
  of your own.
- `hasKnownTokens: false` leaves only yours.
- On Solana, the endpoint has to answer `getTokenAccountsByOwner`. Many free ones do not.
- `useTokens()` returns the same list, with `text` and `usd` for each token, and `usd` for all together.

### Sending

On Ethereum networks with an RPC URL, users can send what they have, to an address or an ENS name. Before the
wallet is asked, Jabat makes sure that:

- the address has no typing error, and is neither a token nor one that nobody owns,
- there is enough, also for the fee, and "Max" leaves enough for that,
- the network would accept the transfer, and the decimals of the token are what the contract says.

It warns if the recipient is a contract, or the user's own account. Then the user sees everything once more, and the
wallet asks as well. Names work if they are stored on Ethereum itself, and consist of plain letters and digits.

## Kisinode

[Kisinode](https://github.com/ikhsan0x/kisinode) is a test network that runs the contracts of Ethereum, with accounts
that have post-quantum keys. Add its chain, and an RPC URL as for any other network:

```tsx
const config = {
  relayUrl: "wss://relay.example.com",
  metadata: { name: "My app", url: "https://app.example.com" },
  chains: ["eip155:1", "eip155:5474"],
  networks: { "eip155:5474": { rpcUrl: "https://rpc.kevincode.space" } },
};
```

The modal then offers the wallet of Kisinode. It is a website, so there is nothing to install, and it opens in a small
window to connect and for every request. Everything else works as you know it: balance, tokens, sending, several
transactions in one, and signing in.

- **Its accounts are its own.** An address of Ethereum looks right on Kisinode, but belongs to nobody, and what is sent
  there is lost. So extensions, such as MetaMask, are never used on it. Users who have both kinds of wallet connect one
  at a time.
- **People see addresses as `kisi…`**, which no other network has, and names that end in `.kisi`. `address` from
  `useJabat()` stays in hex, as contracts want it. `formatKisinodeAddress` from `@jabat/core` translates.
- **Send requests right after a click**, or the browser blocks the window. The request then rejects with the code
  `blocked`.
- **Do not cut the window off.** With the header `Cross-Origin-Opener-Policy: same-origin`, your page cannot hear the
  wallet. Use `same-origin-allow-popups`.
- **To [sign in](#signing-in)**, your server has to ask the network, because only that knows the keys. Pass
  `rpcUrls: { "eip155:5474": "https://…" }` to `verifySignIn`, and use an endpoint that you trust. Accept a body of
  10 kB, because the signatures are long.

## Several transactions at once

Swapping a token usually takes two transactions: one to approve it, and one to swap. `sendCalls` lets the wallet show
both at once, if it can ([ERC-5792](https://eips.ethereum.org/EIPS/eip-5792)):

```tsx
const { sendCalls, activity } = useJabat();

const swap = async () => {
  const id = await sendCalls([
    { to: token, data: approveData },
    { to: exchange, data: swapData, value: 0n },
  ]);
  // Later: "pending", "confirmed", "partial" or "failed".
  const status = activity.find((item) => item.id === id)?.status;
};
```

It works with every Ethereum wallet:

- Wallets that know batches get one request, and some make one transaction of it. MetaMask and Coinbase Wallet do.
- All others are asked for one after the other. With an RPC URL for the network, Jabat waits until each is confirmed,
  because the next may build on it. If the user stops in between, or one fails, the rest is not sent.

That means that only a part may happen. If your app cannot live with that, pass `{ isAtomic: true }` as the second
argument. Wallets that cannot promise all or nothing then send nothing, and `sendCalls` rejects with the code 5760.

## Signing in

A connected address is only a claim: anyone can send your server any address. If your app keeps something for
its users, let them prove that the account is theirs by signing a message
([ERC-4361](https://eips.ethereum.org/EIPS/eip-4361), and its counterpart for Solana). It costs nothing, and your
own server checks it. Nobody else is involved.

Tell Jabat how to talk to your server:

```tsx
const post = (path: string, body: object) =>
  fetch(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });

const config = {
  relayUrl: "wss://relay.example.com",
  metadata: { name: "My app", url: "https://app.example.com" },
  chains: ["eip155:1"],
  signIn: {
    getNonce: () => fetch("/api/nonce").then((response) => response.text()),
    verify: async (proof) => (await post("/api/sign-in", proof)).ok,
    getSession: async () => (await (await fetch("/api/session")).json()).address,
    signOut: () => post("/api/sign-out", {}),
  },
};
```

Then your server decides who gets in:

```ts
import { createNonce, verifySignIn } from "@jabat/core/sign-in";

// GET /api/nonce: remember it for this visitor, for at least ten minutes.
session.nonce = createNonce();

// POST /api/sign-in: use the nonce up, and find out who signed.
const { nonce } = session;
delete session.nonce;
const { address } = await verifySignIn({ ...proof, nonce, domain: "app.example.com" });
session.address = address;
```

- `verifySignIn` rejects unless the account signed this very message, for your `domain`, with this `nonce`, in the
  last ten minutes. Write the domain into your code or your settings. Do not take it from the request.
- `getSession` returns the address that is signed in, or `null`. Jabat asks after a reload, and when the user
  comes back to the tab.
- Users can sign in with a contract account, such as a Safe, if you pass `rpcUrls: { "eip155:1": "https://…" }` to
  `verifySignIn`. It has to be deployed already.
- Guard your server, and not only your page. `signInStatus` is for what you show.

Wallets that support it sign while they connect, so the user approves once. The fingerprint wallets do. With all
others, the modal goes on with a button to sign in, and closing it disconnects. Set `isRequired: false` if your
app is of use without it. Then the user can also sign in later, from the account window. Add a `statement` to say
in the message what they agree to.

Switching to another account signs out, because your server knows only the first one. Switching the network does
not. The [server of the demo](https://github.com/ikhsan0x/jabat/blob/main/examples/react-app/server.ts) is a
complete example without a database.

## The hook

| `useJabat()` returns              |                                                                                                                           |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| `status`                          | `disconnected`, `connecting` or `connected`                                                                               |
| `session`                         | What to send requests to                                                                                                  |
| `chainId`, `address`              | The network and the account in use. Send your requests for these                                                          |
| `accounts`                        | Every account that the wallet shared, on every network                                                                    |
| `activity`                        | The transactions of this session, the latest first                                                                        |
| `wallet`, `passkeyWallet`         | The wallet, if it is an extension or a [fingerprint wallet](#a-wallet-that-opens-with-a-fingerprint)                      |
| `wallets`, `uri`, `error`         | For an interface of your own, see [below](#styling)                                                                       |
| `connect`, `cancel`, `disconnect` | Start and end a connection                                                                                                |
| `switchChain(chainId)`            | Changes the network. Rejects if the user declines                                                                         |
| `selectAccount(address)`          | Changes the account                                                                                                       |
| `sendCalls(calls, options?)`      | Sends [several transactions](#several-transactions-at-once) at once                                                       |
| `signInStatus`                    | `signed-in`, `signed-out`, `signing-in` while the wallet is asked, `checking` while your server is, or `unavailable`      |
| `signIn()`, `signOut()`           | Ask the wallet to [sign in](#signing-in), and leave your server without disconnecting. `signInError` says what went wrong |

```tsx
import { useBalance, useJabat } from "@jabat/react";

function Pay() {
  const { session, chainId, address } = useJabat();
  const { text } = useBalance();
  if (!session) return null;
  const transaction = { from: address, to: "0x…", value: "0x2386f26fc10000" };
  const pay = () =>
    session.request({ chainId, method: "eth_sendTransaction", params: [transaction] });
  return <button onClick={pay}>Pay 0.01 ETH of {text}</button>;
}
```

`useBalance()` returns the balance as `value`, `text` and `usd`, and `useTokens()` the [tokens](#tokens). `useName()` returns the ENS name of the user,
and `useName(address)` that of anyone else. A name is only for people to read: it can change hands, so always
work with the address.

## Staying connected

`JabatProvider` remembers the connection in `localStorage` and restores it after a reload, for up to seven
days. Tabs of the same site share it. Extension wallets come back without asking the user again.

Set `storage` in your `config` to use something else, such as `sessionStorage`, or to `null` to forget the
connection with the page. It also holds the network, the account and the transactions of the session, all of
which are gone after disconnecting. Only the [theme](#themes) that the user chose stays. The stored value contains the key of the session, so a script that runs in your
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

### Themes

Users can choose what the windows of Jabat look like. The button for it is at the top of the window to connect, and of
the account window. Their choice applies at once, and the browser remembers it.

| Theme      |                                                                              |
| ---------- | ---------------------------------------------------------------------------- |
| `auto`     | Looks like your app: your variables, or else light or dark like the page     |
| `light`    | White, whatever the page looks like                                          |
| `dark`     | Dark gray, whatever the page looks like                                      |
| `midnight` | Black with blue. Saves power on screens that make their own light, like OLED |
| `sogan`    | Cream with brown, like batik from Solo and Yogyakarta                        |
| `rimba`    | Deep green. The word means jungle                                            |
| `senja`    | Purple with orange. The word means dusk                                      |

Until they choose, they see `auto`, so nothing changes in an app that has its own colors. To start with another theme, or
to offer fewer, add this to your `config`:

```tsx
const config = {
  relayUrl: "wss://relay.example.com",
  metadata: { name: "My app", url: "https://app.example.com" },
  chains: ["eip155:1"],
  theme: { default: "midnight", choices: ["auto", "midnight", "senja"] },
};
```

`choices: []` takes the choice away.

- A theme colors only the windows. The buttons in your page keep the colors of your page.
- Every theme but `auto` has all colors of its own, in place of yours. The radius and the font stay yours.
- To change a color in all themes, or in one, set it on the window instead of on `:root`:

```css
.jabat-dialog {
  --jabat-accent: #0f5bd7;
  --jabat-accent-text: #ffffff;
}

.jabat-dialog[data-jabat-theme="midnight"] {
  --jabat-surface: #05070d;
}
```

All themes have the contrast that WCAG 2.2 asks for on level AA, and QR codes stay black on white in each.

### Your own interface

To build your own interface, call `connect()` and render `uri` as a QR code, or call
`connect(wallet)` with one of the `wallets`, or `connect("passkey")`.
