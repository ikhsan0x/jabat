import { createClient } from "@redis/client";
import { type MailboxLimits, messageSize, type StoredMessage } from "./mailbox.ts";
import type { AddResult, MessageHandler, Store } from "./store.ts";

/*
 * Keys, which expire by themselves, except for the number of the last message in jabat:id:
 *   jabat:t:<topic>   hash    id -> "<expiry>|<sender>|<payload>"
 *   jabat:s:<sender>  zset    "<topic>:<id>:<size>", by expiry
 *   jabat:b:<sender>  number  bytes of those messages
 *   jabat:n:<topic>   string  whom to notify
 * "jabat:s" and "jabat:b" without a sender count the messages of everyone. New messages are
 * published on the channel jabat:c:<topic>.
 */

/** Longer than any message lives, so that the counters outlast what they count. */
const COUNTER_TTL_MS = 25 * 60 * 60_000;

/** Counts expired messages out. Runs as one step, so instances cannot get in each other's way. */
const FORGET_EXPIRED = `
local function forgetExpired(suffix, now)
  local expired = redis.call('ZRANGEBYSCORE', 'jabat:s' .. suffix, '-inf', now)
  for _, member in ipairs(expired) do
    redis.call('DECRBY', 'jabat:b' .. suffix, string.match(member, '%d+$'))
    redis.call('ZREM', 'jabat:s' .. suffix, member)
  end
end`;

const ADD = `${FORGET_EXPIRED}
local topic, sender, payload = ARGV[1], ARGV[2], ARGV[3]
local now, expiresAt, size = tonumber(ARGV[4]), tonumber(ARGV[5]), tonumber(ARGV[6])
local maxPerTopic, maxPerSender, maxBytes = tonumber(ARGV[7]), tonumber(ARGV[8]), tonumber(ARGV[9])
local messages, counters = 'jabat:t:' .. topic, { [''] = maxBytes, [':' .. sender] = maxPerSender }
for suffix, limit in pairs(counters) do
  forgetExpired(suffix, now)
  if tonumber(redis.call('GET', 'jabat:b' .. suffix) or 0) + size > limit then return false end
end
if redis.call('HLEN', messages) >= maxPerTopic then
  local all = redis.call('HGETALL', messages)
  for i = 1, #all, 2 do
    if tonumber(string.match(all[i + 1], '^%d+')) <= now then
      redis.call('HDEL', messages, all[i])
    end
  end
  if redis.call('HLEN', messages) >= maxPerTopic then return false end
end
local id = redis.call('INCR', 'jabat:id')
redis.call('HSET', messages, id, ARGV[5] .. '|' .. sender .. '|' .. payload)
if redis.call('PTTL', messages) < expiresAt - now then
  redis.call('PEXPIREAT', messages, expiresAt)
end
for suffix in pairs(counters) do
  redis.call('ZADD', 'jabat:s' .. suffix, expiresAt, topic .. ':' .. id .. ':' .. size)
  redis.call('INCRBY', 'jabat:b' .. suffix, size)
  redis.call('PEXPIRE', 'jabat:s' .. suffix, ${COUNTER_TTL_MS})
  redis.call('PEXPIRE', 'jabat:b' .. suffix, ${COUNTER_TTL_MS})
end
return { id, redis.call('PUBLISH', 'jabat:c:' .. topic, id .. '|' .. payload) }`;

const REMOVE = `
local topic, id = ARGV[1], ARGV[2]
local stored = redis.call('HGET', 'jabat:t:' .. topic, id)
if not stored then return 0 end
redis.call('HDEL', 'jabat:t:' .. topic, id)
local sender, payload = string.match(stored, '^%d+|([^|]*)|(.*)$')
local size = #payload + tonumber(ARGV[3])
for _, suffix in ipairs({ '', ':' .. sender }) do
  if redis.call('ZREM', 'jabat:s' .. suffix, topic .. ':' .. id .. ':' .. size) == 1 then
    redis.call('DECRBY', 'jabat:b' .. suffix, size)
  end
end
return 1`;

type Client = ReturnType<typeof createClient>;

/**
 * Keeps messages in Redis, so that they survive a restart and reach other instances.
 *
 * Needs a single Redis or a primary with replicas. A Redis cluster does not work, because the
 * scripts touch several keys.
 */
export class RedisStore implements Store {
  readonly #limits: MailboxLimits;
  readonly #client: Client;
  /** A connection that listens cannot do anything else. */
  readonly #subscriber: Client;

  private constructor(client: Client, limits: MailboxLimits) {
    this.#client = client;
    this.#subscriber = client.duplicate();
    this.#limits = limits;
  }

  /** Connects, and rejects if that fails. Later, it reconnects by itself. */
  static async connect(url: string, limits: MailboxLimits): Promise<RedisStore> {
    let hasConnected = false;
    const client: Client = createClient({
      url,
      // While Redis is away, fail at once. Clients then come back later with the same message.
      disableOfflineQueue: true,
      socket: {
        reconnectStrategy: (retries, cause) =>
          hasConnected ? Math.min(2_000, 50 * 2 ** retries) + Math.random() * 200 : cause,
      },
    }) as Client;
    const store = new RedisStore(client, limits);
    for (const connection of [store.#client, store.#subscriber]) {
      // Without a handler, the first error would end the process.
      connection.on("error", (error: Error) => {
        if (hasConnected) console.error(`Redis: ${error.message}`);
      });
    }
    await Promise.all([store.#client.connect(), store.#subscriber.connect()]);
    hasConnected = true;
    return store;
  }

  get isReady(): boolean {
    return this.#client.isReady && this.#subscriber.isReady;
  }

  async add(
    topic: string,
    payload: string,
    ttlSeconds: number,
    sender: string,
  ): Promise<AddResult | null> {
    const now = Date.now();
    const { maxMessagesPerTopic, maxBytesPerSender, maxBytes } = this.#limits;
    const reply = await this.#client.eval(ADD, {
      arguments: [
        topic,
        sender,
        payload,
        ...[now, now + ttlSeconds * 1000, messageSize(payload)].map(String),
        ...[maxMessagesPerTopic, maxBytesPerSender, maxBytes].map(String),
      ],
    });
    if (!Array.isArray(reply)) return null;
    const [id, listeners] = reply.map(Number);
    return { id: id ?? 0, hasListener: (listeners ?? 0) > 0 };
  }

  async list(topic: string): Promise<Pick<StoredMessage, "id" | "payload">[]> {
    const now = Date.now();
    const stored = await this.#client.hGetAll(`jabat:t:${topic}`);
    return Object.entries(stored)
      .flatMap(([id, value]) => {
        const [, expiresAt, payload] = /^(\d+)\|[^|]*\|(.*)$/s.exec(value) ?? [];
        return payload !== undefined && Number(expiresAt) > now
          ? [{ id: Number(id), payload }]
          : [];
      })
      .sort((a, b) => a.id - b.id);
  }

  async has(topic: string, id: number): Promise<boolean> {
    return (await this.#client.hExists(`jabat:t:${topic}`, String(id))) === 1;
  }

  async remove(topic: string, id: number): Promise<void> {
    await this.#client.eval(REMOVE, { arguments: [topic, String(id), String(messageSize(""))] });
  }

  async listen(topic: string, handler: MessageHandler): Promise<() => Promise<void>> {
    const channel = `jabat:c:${topic}`;
    const listener = (message: string): void => {
      const separator = message.indexOf("|");
      handler({
        id: Number(message.slice(0, separator)),
        payload: message.slice(separator + 1),
      });
    };
    await this.#subscriber.subscribe(channel, listener);
    return () => this.#subscriber.unsubscribe(channel, listener);
  }

  async setPushUrl(topic: string, url: string, ttlSeconds: number): Promise<void> {
    await this.#client.set(`jabat:n:${topic}`, url, {
      expiration: { type: "EX", value: ttlSeconds },
    });
  }

  getPushUrl(topic: string): Promise<string | null> {
    return this.#client.get(`jabat:n:${topic}`);
  }

  sweep(): void {}

  async close(): Promise<void> {
    this.#client.destroy();
    this.#subscriber.destroy();
  }
}
