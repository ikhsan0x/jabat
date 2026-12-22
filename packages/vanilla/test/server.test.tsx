import { expect, it } from "vitest";
import { createJabat } from "../src/index.tsx";

it("does nothing on a server", () => {
  expect(typeof document).toBe("undefined");
  const jabat = createJabat({
    relayUrl: "wss://relay.example",
    metadata: { name: "Example", url: "https://app.example" },
    chains: ["eip155:1"],
  });
  expect(jabat.getState()).toMatchObject({ status: "disconnected", address: null });
  jabat.destroy();
});
