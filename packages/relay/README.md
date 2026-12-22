# @jabat/relay

Delivers encrypted [Jabat](https://github.com/ikhsan0x/jabat) messages between apps and wallets. While the receiver is
away, it keeps a message for minutes, or for 24 hours at most: in memory, or in Redis if you give it one. It
cannot read messages, and writes no logs about its clients. Experimental and not audited.

## Run it

With Docker, from the root of this repository:

```bash
docker build -f packages/relay/Dockerfile -t jabat-relay .
```

```bash
docker run -p 127.0.0.1:8787:8787 jabat-relay
```

Or with Node.js, after `pnpm build`:

```bash
node packages/relay/dist/cli.js
```

| Variable                | Default                          | Meaning                                                                                 |
| ----------------------- | -------------------------------- | --------------------------------------------------------------------------------------- |
| `HOST`                  | `127.0.0.1`, in Docker `0.0.0.0` | Address to listen on                                                                    |
| `PORT`                  | `8787`                           | Port to listen on                                                                       |
| `CLIENT_ADDRESS_HEADER` |                                  | Header in which your proxy passes on the client's IP address, see below                 |
| `REDIS_URL`             |                                  | Where to keep waiting messages, such as `redis://localhost:6379`. Without it, in memory |
| `PUSH_HOSTS`            |                                  | Hosts of push services that wallets may use, separated by commas, see below             |

`GET /health` answers with status 200 while the relay is running, and with 503 while its Redis is away.

## Make it public

- **Put it behind a proxy that terminates TLS.** Clients refuse `ws://`, except on localhost.
- **Tell it where the client's address is.** The relay limits what each IP address can do. Behind a proxy,
  all connections seem to come from the proxy, so everyone would share one limit. Set
  `CLIENT_ADDRESS_HEADER` to the header that your proxy sets, often `x-real-ip`. Do this only if the proxy
  overwrites the header and is the only way in. Otherwise clients can invent addresses.
- **Use Redis for more than one instance, or to survive restarts.** Without it, both sides have to reach the
  same process, and a restart loses the messages that wait. Sessions survive it either way. Do not let an
  old and a new version overlap during a deployment without Redis.

### With Redis

Relays that share a `REDIS_URL` work as one: an app and a wallet can be connected to different ones. While
Redis is away, clients are turned away and come back by themselves. A single Redis or a primary with
replicas works, a Redis cluster does not.

Redis holds what the relay otherwise has in memory: encrypted messages, and how much each IP address has
waiting. Turn off its persistence if none of that may reach a disk. The limits on connections and frames
count per instance.

### Notifications

A wallet can ask to be woken up when a message waits. It gives the relay the URL of its own push service,
and the relay sends an empty POST request there. That tells the service which device to wake up, and nothing
about the app or the message.

This is off until you list the hosts you trust in `PUSH_HOSTS`, for example `push.wallet.example`. The relay
calls no other host, because otherwise anyone could use it to reach servers inside your network.

### On Railway

Create a service from this repository, and set:

| Setting                            | Value                                      |
| ---------------------------------- | ------------------------------------------ |
| Variable `RAILWAY_DOCKERFILE_PATH` | `packages/relay/Dockerfile`                |
| Variable `CLIENT_ADDRESS_HEADER`   | `x-real-ip`                                |
| Health check path                  | `/health`                                  |
| Replicas                           | 1, in one region, or more with `REDIS_URL` |

## Limits

| Limit                                                 | Default                               |
| ----------------------------------------------------- | ------------------------------------- |
| Size of a frame                                       | 64 KiB                                |
| Topics per connection                                 | 16                                    |
| Messages waiting per topic                            | 64                                    |
| Memory for waiting messages, in total and per address | 64 MiB and 4 MiB                      |
| Open connections, in total and per address            | 10,000 and 256                        |
| New connections per address                           | 300 per minute                        |
| Frames per address                                    | 50 per second on average, 500 at once |

An IPv6 address counts together with the rest of its /64 network. The limits per address are generous,
because everyone on the same mobile network can share one. Clients that go over them are cut off, and
`@jabat/core` tries again after a pause.

To know who is over a limit, the relay remembers addresses while they are connected and for about a minute
afterwards. They stay in memory and are never logged. Your proxy or hosting provider may keep logs of its
own, so check those before you promise anything to users.

`startRelay` offers the same server from code, with an option for each limit.
