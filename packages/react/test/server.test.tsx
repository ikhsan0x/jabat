import { renderToString } from "react-dom/server";
import { expect, it } from "vitest";
import { ConnectButton, JabatProvider } from "../src/index.ts";

it("renders on a server", () => {
  const config = {
    relayUrl: "wss://relay.example",
    metadata: { name: "Example", url: "https://app.example" },
    chains: ["eip155:1"],
  };
  const html = renderToString(
    <JabatProvider config={config}>
      <ConnectButton />
    </JabatProvider>,
  );
  expect(html).toContain("Connect wallet");
});
