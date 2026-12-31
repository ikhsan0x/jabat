// @vitest-environment jsdom
import { createKisinodeWallet, KISINODE_CHAIN_ID } from "@jabat/core";
import {
  connect,
  createConfig,
  createStorage,
  getAccount,
  injected,
  sendCalls,
  signMessage,
} from "@wagmi/core";
import { defineChain, type EIP1193Provider, http } from "viem";
import { expect, it, vi } from "vitest";
import { FakeKisinode } from "../../core/test/fake-kisinode.ts";

const kisinode = defineChain({
  id: 5474,
  name: "Kisinode",
  nativeCurrency: { name: "KISI", symbol: "KISI", decimals: 18 },
  rpcUrls: { default: { http: ["https://rpc.kevincode.space"] } },
});

// The README shows this.
it("connects the wallet of Kisinode through the connector for extensions", async () => {
  const website = new FakeKisinode();
  vi.stubGlobal("open", website.open);
  const { id, name, provider } = createKisinodeWallet();
  const config = createConfig({
    chains: [kisinode],
    multiInjectedProviderDiscovery: false,
    transports: { [kisinode.id]: http() },
    storage: createStorage({ storage: window.localStorage }),
    connectors: [injected({ target: { id, name, provider: provider as EIP1193Provider } })],
  });
  const [connector] = config.connectors;
  if (!connector) throw new Error("wagmi did not create the connector");

  await connect(config, { connector });
  const { address, chainId, status } = getAccount(config);
  expect(address?.toLowerCase()).toBe(website.account);
  expect(`eip155:${chainId}`).toBe(KISINODE_CHAIN_ID);
  expect(status).toBe("connected");

  await signMessage(config, { message: "Hello" });
  const to = website.account;
  await sendCalls(config, { calls: [{ to }, { to }] });
  expect(website.calls.map(({ method }) => method)).toEqual(["connect", "signMessage", "send"]);
});
