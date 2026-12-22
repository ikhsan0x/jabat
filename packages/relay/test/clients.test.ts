import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { addressKey, Clients } from "../src/clients.ts";

describe("Clients", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  const limits = { maxConnections: 2, connectionsPerMinute: 60, framesPerSecond: 1 };

  it("limits open connections per address", () => {
    const clients = new Clients(limits);
    expect([1, 2, 3].map(() => clients.connect("a"))).toEqual([true, true, false]);
    expect(clients.connect("b")).toBe(true);
    clients.disconnect("a");
    expect(clients.connect("a")).toBe(true);
  });

  it("limits how fast an address connects again", () => {
    const clients = new Clients({ ...limits, connectionsPerMinute: 2 });
    const reconnect = () => {
      const isAllowed = clients.connect("a");
      if (isAllowed) clients.disconnect("a");
      return isAllowed;
    };
    expect([reconnect(), reconnect(), reconnect()]).toEqual([true, true, false]);
    vi.advanceTimersByTime(30_000);
    expect([reconnect(), reconnect()]).toEqual([true, false]);
  });

  it("allows bursts of frames, but not a flood", () => {
    const clients = new Clients(limits);
    clients.connect("a");
    const sent = Array.from({ length: 12 }, () => clients.send("a"));
    expect(sent.filter(Boolean)).toHaveLength(10);
    vi.advanceTimersByTime(2_000);
    expect([clients.send("a"), clients.send("a"), clients.send("a")]).toEqual([true, true, false]);
  });

  it("does not forget an address that would get a fresh allowance by that", () => {
    const clients = new Clients({ ...limits, connectionsPerMinute: 1 });
    clients.connect("a");
    clients.disconnect("a");
    clients.sweep();
    expect(clients.connect("a")).toBe(false);
  });
});

describe("addressKey", () => {
  it.each([
    ["203.0.113.7", "203.0.113.7"],
    [" 203.0.113.7 ", "203.0.113.7"],
    ["::ffff:203.0.113.7", "203.0.113.7"],
    ["2001:db8:1:2:3:4:5:6", "2001:db8:1:2::/64"],
    ["2001:0DB8:0001:0002::9", "2001:db8:1:2::/64"],
    ["2001:db8::1", "2001:db8:0:0::/64"],
    ["::1", "0:0:0:0::/64"],
    ["fe80::1%eth0", "fe80:0:0:0::/64"],
    ["unknown", null],
    ["", null],
    [undefined, null],
  ])("counts %s as %s", (address, key) => {
    expect(addressKey(address)).toBe(key);
  });
});
