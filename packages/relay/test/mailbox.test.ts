import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Mailbox } from "../src/mailbox.ts";

const payloads = (mailbox: Mailbox, topic: string) =>
  mailbox.list(topic).map(({ payload }) => payload);

describe("Mailbox", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("keeps messages in order until they are removed", () => {
    const mailbox = new Mailbox({ maxMessagesPerTopic: 9, maxBytes: 9_999 });
    const first = mailbox.add("a", "1", 60);
    mailbox.add("a", "2", 60);
    mailbox.add("b", "3", 60);
    expect(payloads(mailbox, "a")).toEqual(["1", "2"]);
    if (first) {
      mailbox.remove("b", first.id);
      mailbox.remove("a", first.id);
    }
    expect(payloads(mailbox, "a")).toEqual(["2"]);
    expect(payloads(mailbox, "b")).toEqual(["3"]);
  });

  it("forgets each message when its time is up", () => {
    const mailbox = new Mailbox({ maxMessagesPerTopic: 9, maxBytes: 9_999 });
    mailbox.add("a", "short", 1);
    mailbox.add("a", "long", 60);
    vi.advanceTimersByTime(1_000);
    expect(payloads(mailbox, "a")).toEqual(["long"]);
  });

  it("refuses more than a topic may hold, and makes room when messages expire", () => {
    const mailbox = new Mailbox({ maxMessagesPerTopic: 2, maxBytes: 9_999 });
    mailbox.add("a", "1", 1);
    mailbox.add("a", "2", 60);
    expect(mailbox.add("a", "3", 60)).toBeNull();
    expect(mailbox.add("b", "3", 60)).not.toBeNull();
    vi.advanceTimersByTime(1_000);
    expect(mailbox.add("a", "3", 60)).not.toBeNull();
  });

  it("limits the memory of all topics together, and frees what is removed", () => {
    const mailbox = new Mailbox({ maxMessagesPerTopic: 9, maxBytes: 1_000 });
    const big = mailbox.add("a", "x".repeat(500), 60);
    expect(mailbox.add("b", "x".repeat(500), 60)).toBeNull();
    if (big) mailbox.remove("a", big.id);
    expect(mailbox.add("b", "x".repeat(500), 60)).not.toBeNull();
  });
});
