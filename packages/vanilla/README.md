# @jabat/vanilla

The connect button and the windows of [Jabat](https://github.com/ikhsan0x/jabat) for any website: plain
HTML, Vue, Svelte, or whatever you use. Experimental and not audited.

It has everything that [`@jabat/react`](https://github.com/ikhsan0x/jabat/tree/main/packages/react) has, because it
draws the same components. In place of React it brings [Preact](https://preactjs.com), which is much smaller.
See it on a [page without a build](https://jabat.kevincode.space/vanilla/).

## With a script tag

`jabat.global.js` is one file with everything in it, about 220 kB compressed. The list of known tokens and their icons
make up a quarter of that. The file puts `Jabat` into the page:

```html
<div id="wallet"></div>

<script src="jabat.global.js"></script>
<script>
  const jabat = Jabat.createJabat({
    relayUrl: "wss://relay.example.com",
    metadata: { name: "My app", url: location.origin },
    chains: ["eip155:1"],
  });
  jabat.mountButton(document.getElementById("wallet"));
</script>
```

Take the file from the package and put it next to your page. You can also load it from a CDN, but then the CDN
can change what your users sign. In that case, name an exact version, and add an
[`integrity` attribute](https://developer.mozilla.org/docs/Web/Security/Subresource_Integrity).

## With a bundler

```bash
npm install @jabat/vanilla
```

```js
import { createJabat } from "@jabat/vanilla";

const jabat = createJabat({
  relayUrl: "wss://relay.example.com",
  metadata: { name: "My app", url: location.origin },
  chains: ["eip155:1"],
});
jabat.mountButton(document.querySelector("#wallet"));
```

This takes about 45 kB compressed, and loads the lists of wallets and tokens, and all icons, only when they are
needed.

## What it can do

`createJabat(config)` restores the last connection and looks for wallets. Call it once. The `config` is the same
as [in React](https://github.com/ikhsan0x/jabat/tree/main/packages/react#the-connected-account).

| Function                                         |                                                                                                                                                                                    |
| ------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `mountButton(element, options?)`                 | Puts the button into an element. Returns a function that removes it. The options are `label`, `showNetwork` and `showBalance`                                                      |
| `open(page?)`, `close()`                         | Opens the window to connect. With a wallet connected, opens the account, or its page `networks`, `accounts`, `receive`, `send`, `tokens`, `activity`, `settings` or `sign-in`      |
| `getState()`                                     | The connection as it is now, such as `status`, `session`, `chainId` and `address`. The same as [`useJabat()`](https://github.com/ikhsan0x/jabat/tree/main/packages/react#the-hook) |
| `subscribe(listener)`                            | Calls the listener with the state, now and after every change. Returns a function that stops it                                                                                    |
| `connect(wallet?)`, `cancel()`, `disconnect()`   | Start and end a connection, for an interface of your own                                                                                                                           |
| `switchChain(chainId)`, `selectAccount(address)` | Change the network and the account                                                                                                                                                 |
| `sendCalls(calls, options?)`                     | Sends [several transactions at once](https://github.com/ikhsan0x/jabat/tree/main/packages/react#several-transactions-at-once), if the wallet can                                   |
| `signIn()`, `signOut()`                          | Prove to [your server](https://github.com/ikhsan0x/jabat/tree/main/packages/react#signing-in) that the account is theirs, and leave it again                                       |
| `destroy()`                                      | Removes everything from the page. The session goes on                                                                                                                              |

Send requests through the session:

```js
const { session, chainId, address } = jabat.getState();
const signature = await session.request({
  chainId,
  method: "personal_sign",
  params: ["0x48656c6c6f", address],
});
```

For ethers or viem, `createEthereumProvider(session, { chainId })` turns the session into a provider. It is in
`Jabat` with the script tag, and in `@jabat/core` otherwise.

## Vue

```vue
<script setup>
import { createJabat } from "@jabat/vanilla";
import { onMounted, onUnmounted, shallowRef, useTemplateRef } from "vue";

const jabat = createJabat({
  relayUrl: "wss://relay.example.com",
  metadata: { name: "My app", url: location.origin },
  chains: ["eip155:1"],
});
const state = shallowRef(jabat.getState());
const place = useTemplateRef("place");

onMounted(() => {
  jabat.mountButton(place.value);
  jabat.subscribe((next) => {
    state.value = next;
  });
});
onUnmounted(() => jabat.destroy());
</script>

<template>
  <div ref="place"></div>
  <p v-if="state.address">Hello {{ state.address }}</p>
</template>
```

## Svelte

```svelte
<script>
  import { createJabat } from "@jabat/vanilla";
  import { onDestroy } from "svelte";

  const jabat = createJabat({
    relayUrl: "wss://relay.example.com",
    metadata: { name: "My app", url: location.origin },
    chains: ["eip155:1"],
  });
  let state = $state.raw(jabat.getState());
  jabat.subscribe((next) => {
    state = next;
  });
  onDestroy(() => jabat.destroy());
</script>

<div {@attach (element) => jabat.mountButton(element)}></div>
{#if state.address}<p>Hello {state.address}</p>{/if}
```

Other frameworks work the same way: give `mountButton` an element once it is in the page, and call what it
returns when the element goes away.

## Styling

The styles come with the code, and need no exception in a content security policy. Override the
[variables](https://github.com/ikhsan0x/jabat/tree/main/packages/react#styling) in your own CSS:

```css
:root {
  --jabat-accent: #0f5bd7;
  --jabat-accent-text: #ffffff;
}
```

Users can also choose a [theme](https://github.com/ikhsan0x/jabat/tree/main/packages/react#themes) for the windows. Pass
`theme` to `createJabat` to start with another one, or to offer fewer:

```js
const jabat = createJabat({
  relayUrl: "wss://relay.example.com",
  metadata: { name: "My app", url: location.origin },
  chains: ["eip155:1"],
  theme: { default: "midnight", choices: ["auto", "midnight", "senja"] },
});
```
