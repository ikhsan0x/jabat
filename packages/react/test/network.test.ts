import { describe, expect, it } from "vitest";
import { networkIcons } from "../src/networks/icons.ts";
import {
  describeNetwork,
  explorerLink,
  formatAmount,
  showAddress,
} from "../src/networks/network.ts";
import { select } from "../src/selection.ts";

const solana = "solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp";
const devnet = "solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1";

describe("formatAmount", () => {
  it.each([
    [0n, "0"],
    [1n, "<0.0001"],
    [99_999_999_999_999n, "<0.0001"],
    [100_000_000_000_000n, "0.0001"],
    [1_000_000_000_000_000_000n, "1"],
    // Rounding up would show more than there is.
    [1_999_990_000_000_000_000n, "1.9999"],
    [1_234_567_500_000_000_000_000_000n, "1,234,567.5"],
  ])("shows %s wei as %s", (value, expected) => {
    expect(formatAmount(value, 18)).toBe(expected);
  });

  it("knows other decimals", () => {
    expect(formatAmount(1_500_000_000n, 9)).toBe("1.5");
    expect(formatAmount(7n, 0)).toBe("7");
  });
});

describe("networks", () => {
  it("have a name even if Jabat does not know them", () => {
    expect(describeNetwork("eip155:777")).toMatchObject({ name: "Network 777", explorerUrl: null });
    const own = describeNetwork("eip155:777", { name: "Mine", symbol: "ME", decimals: 6 });
    expect(own).toMatchObject({ name: "Mine", symbol: "ME", decimals: 6, rpcUrl: null });
    expect(describeNetwork("eip155:1", { rpcUrl: "https://x.example" })).toMatchObject({
      name: "Ethereum",
      rpcUrl: "https://x.example",
    });
  });

  it("link to the right page of the explorer", () => {
    const link = (chainId: string, kind: "account" | "transaction") =>
      explorerLink(describeNetwork(chainId), kind, "id");
    expect(link("eip155:1", "account")).toBe("https://etherscan.io/address/id");
    expect(link("eip155:1", "transaction")).toBe("https://etherscan.io/tx/id");
    expect(link(solana, "account")).toBe("https://solscan.io/account/id");
    expect(link(devnet, "transaction")).toBe("https://solscan.io/tx/id?cluster=devnet");
    expect(link("eip155:777", "account")).toBeNull();
    const address = `0x${"00".repeat(20)}`;
    expect(explorerLink(describeNetwork("eip155:5474"), "account", address)).toBe(
      "https://kisiscan.kevincode.space/address/kisi1111111111111111111111111114nidxc",
    );
  });

  it("show addresses the way that their users know", () => {
    const address = "0x4b49534900000000000000000000000000000005";
    expect(showAddress("eip155:5474", address)).toBe("kisi7s5X814zEANY2QViXHLhMQWaF4ZcQnrz9");
    expect(showAddress("eip155:1", address)).toBe(address);
    expect(showAddress(null, address)).toBe(address);
  });

  it("each have an icon and a secure explorer if they are known", () => {
    for (const chainId of Object.keys(networkIcons)) {
      const { name, explorerUrl } = describeNetwork(chainId);
      expect(name).not.toMatch(/^Network/);
      expect(new URL(explorerUrl ?? "").protocol).toBe("https:");
    }
  });
});

describe("prices", () => {
  it("are known for real money only", () => {
    expect(describeNetwork("eip155:1").usdFeed).toMatch(/^0x/);
    expect(describeNetwork("eip155:8453").usdFeed).toBe(describeNetwork("eip155:1").usdFeed);
    expect(describeNetwork("eip155:11155111").usdFeed).toBeNull();
    // Anyone can call their currency ETH.
    expect(describeNetwork("eip155:777", { symbol: "ETH" }).usdFeed).toBeNull();
    expect(describeNetwork("eip155:999").usdFeed).toBeNull();
  });
});

describe("select", () => {
  const accounts = ["eip155:1:0xa", "eip155:1:0xb", "eip155:10:0xa", `${solana}:abc`];

  it("keeps the wish where the wallet allows it", () => {
    expect(select(accounts, {})).toEqual({ chainId: "eip155:1", address: "0xa" });
    expect(select(accounts, { address: "0xb" })).toEqual({ chainId: "eip155:1", address: "0xb" });
    expect(select(accounts, { chainId: "eip155:10", address: "0xb" })).toEqual({
      chainId: "eip155:10",
      address: "0xa",
    });
    expect(select(accounts, { chainId: solana, address: "0xa" })).toEqual({
      chainId: solana,
      address: "abc",
    });
    expect(select(accounts, { chainId: "eip155:5" }).chainId).toBe("eip155:1");
  });
});
