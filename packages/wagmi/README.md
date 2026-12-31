# @jabat/wagmi

A [wagmi](https://wagmi.sh) connector for [Jabat](https://github.com/ikhsan0x/jabat). Experimental and not
audited.

```bash
npm install @jabat/wagmi @wagmi/core viem
```

```ts
import { jabat } from "@jabat/wagmi";
import { createConfig, http } from "@wagmi/core";
import { mainnet } from "viem/chains";

export const config = createConfig({
  chains: [mainnet],
  transports: { [mainnet.id]: http() },
  connectors: [
    jabat({
      relayUrl: "wss://relay.example.com",
      metadata: { name: "My app", url: "https://app.example.com" },
    }),
  ],
});
```

wagmi finds browser extensions by itself. This connector adds wallets that support Jabat, on a phone or
anywhere else.

## Show the code

While `connect` waits for the user, the connector emits a message with the pairing URI. wagmi emits other
messages too, so check the type:

```ts
import { connect } from "@wagmi/core";

const connector = config.connectors.find(({ id }) => id === "jabat");
connector?.emitter.on("message", ({ type, data }) => {
  if (type === "display_uri") showQrCode(data as string);
});
if (connector) await connect(config, { connector });
```

`connect` rejects with a `UserRejectedRequestError` when the user declines. If the user closes the code
instead, call the connector's `cancelPairing()`.

## Kisinode

[Kisinode](https://github.com/ikhsan0x/kisinode) is a test network whose accounts have post-quantum keys. Its wallet is a
website that opens in a window. It needs no relay, so it goes into wagmi's own connector for extensions:

```ts
import { createKisinodeWallet } from "@jabat/core";
import { injected } from "@wagmi/core";
import { defineChain, type EIP1193Provider } from "viem";

export const kisinode = defineChain({
  id: 5474,
  name: "Kisinode",
  nativeCurrency: { name: "KISI", symbol: "KISI", decimals: 18 },
  rpcUrls: { default: { http: ["https://rpc.kevincode.space"] } },
});

const { id, name, provider } = createKisinodeWallet();
export const kisinodeWallet = injected({
  target: { id, name, provider: provider as EIP1193Provider },
});
```

Do not let users of other extensions switch to it. [Their address belongs to nobody
there](https://github.com/ikhsan0x/jabat/tree/main/packages/core#kisinode).

## Good to know

- wagmi reconnects after a reload, for up to seven days. The session is kept in wagmi's `storage`, and
  contains a key: a script that can read it can send requests to the wallet.
- `switchChain` works for the chains the user approved. For others, connect again.
- Reading the chain goes through your `transports`, not through the wallet.
- `sendCalls` works with every wallet. One that knows no batches is asked for one call after the other, unless you
  set `forceAtomic`. `getCallsStatus` then needs no wallet.
- Without wagmi, `createEthereumProvider` from `@jabat/core` turns a session into an EIP-1193 provider for
  viem, ethers and others.
