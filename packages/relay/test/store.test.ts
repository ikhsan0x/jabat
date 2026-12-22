import { afterEach, describe, expect, it, vi } from "vitest";
import type { MailboxLimits } from "../src/mailbox.ts";
import { RedisStore } from "../src/redis-store.ts";
import { MemoryStore, type Store } from "../src/store.ts";
import { redisUrl } from "./redis.ts";

const generous: MailboxLimits = {
  maxMessagesPerTopic: 9,
  maxBytes: 100_000_000,
  maxBytesPerSender: 100_000,
};
const stores = [
  { name: "MemoryStore", isAvailable: true, open: async (l: MailboxLimits) => new MemoryStore(l) },
  {
    name: "RedisStore",
    isAvailable: redisUrl !== undefined,
    open: (l: MailboxLimits) => RedisStore.connect(redisUrl ?? "", l),
  },
];
/** Redis keeps what earlier tests wrote, so every test uses names of its own. */
const unique = () => crypto.randomUUID();

describe.each(stores.filter(({ isAvailable }) => isAvailable))("$name", ({ open }) => {
  let store: Store;
  afterEach(() => store.close());

  const payloads = async (topic: string) => (await store.list(topic)).map(({ payload }) => payload);
  const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

  it("keeps messages in order until they are removed", async () => {
    store = await open(generous);
    const [topic, other] = [unique(), unique()];
    const first = await store.add(topic, "1", 60, unique());
    await store.add(topic, "with | and \n in it", 60, unique());
    await store.add(other, "3", 60, unique());
    expect(await payloads(topic)).toEqual(["1", "with | and \n in it"]);
    const id = first?.id ?? -1;
    await store.remove(other, id);
    expect(await store.has(topic, id)).toBe(true);
    await store.remove(topic, id);
    await store.remove(topic, id);
    expect(await store.has(topic, id)).toBe(false);
    expect(await payloads(topic)).toEqual(["with | and \n in it"]);
    expect(await payloads(other)).toEqual(["3"]);
  });

  it("forgets each message when its time is up, and then has room again", async () => {
    store = await open({ ...generous, maxMessagesPerTopic: 2 });
    const topic = unique();
    const sender = unique();
    await store.add(topic, "short", 1, sender);
    await store.add(topic, "long", 60, sender);
    expect(await store.add(topic, "too many", 60, sender)).toBeNull();
    await wait(1_050);
    expect(await payloads(topic)).toEqual(["long"]);
    expect(await store.add(topic, "fits", 60, sender)).not.toBeNull();
    expect(await payloads(topic)).toEqual(["long", "fits"]);
  });

  it("limits the memory of a sender, and frees what is removed or expired", async () => {
    store = await open({ ...generous, maxBytesPerSender: 1_000 });
    const [topic, me, you] = [unique(), unique(), unique()];
    const big = "x".repeat(500);
    const first = await store.add(topic, big, 60, me);
    expect(await store.add(topic, big, 60, me)).toBeNull();
    expect(await store.add(topic, big, 60, you)).not.toBeNull();
    await store.remove(topic, first?.id ?? -1);
    expect(await store.add(topic, big, 1, me)).not.toBeNull();
    expect(await store.add(topic, big, 60, me)).toBeNull();
    await wait(1_050);
    expect(await store.add(topic, big, 60, me)).not.toBeNull();
  });

  it("limits the memory of everyone together", async () => {
    store = await open({ ...generous, maxBytes: 0 });
    expect(await store.add(unique(), "x", 60, unique())).toBeNull();
  });

  it("passes new messages to listeners, and knows whether there are any", async () => {
    store = await open(generous);
    const topic = unique();
    const handler = vi.fn();
    expect(await store.add(topic, "before", 60, unique())).toMatchObject({ hasListener: false });
    const stop = await store.listen(topic, handler);
    const added = await store.add(topic, "now | here", 60, unique());
    expect(added).toMatchObject({ hasListener: true });
    await vi.waitFor(() =>
      expect(handler).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ id: added?.id, payload: "now | here" }),
      ),
    );
    await stop();
    expect(await store.add(topic, "after", 60, unique())).toMatchObject({ hasListener: false });
  });

  it("remembers whom to notify, for a while", async () => {
    store = await open(generous);
    const topic = unique();
    expect(await store.getPushUrl(topic)).toBeNull();
    await store.setPushUrl(topic, "https://push.example/1", 1);
    expect(await store.getPushUrl(topic)).toBe("https://push.example/1");
    await wait(1_050);
    expect(await store.getPushUrl(topic)).toBeNull();
  });
});
