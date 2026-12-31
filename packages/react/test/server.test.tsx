import { renderToString } from "react-dom/server";
import { expect, it } from "vitest";
import { ConnectButton, ConnectModal, JabatProvider } from "../src/index.ts";

const config = {
  relayUrl: "wss://relay.example",
  metadata: { name: "Example", url: "https://app.example" },
  chains: ["eip155:1"],
};

it("renders on a server", () => {
  const html = renderToString(
    <JabatProvider config={config}>
      <ConnectButton />
    </JabatProvider>,
  );
  expect(html).toContain("Connect wallet");
});

it("renders the default theme on a server, because only the browser knows the choice", () => {
  const html = renderToString(
    <JabatProvider config={{ ...config, theme: { default: "midnight" } }}>
      <ConnectModal open onClose={() => {}} />
    </JabatProvider>,
  );
  expect(html).toContain('data-jabat-theme="midnight"');
});
