# @jabat/relay

Delivers encrypted [Jabat](https://github.com/ikhsan0x/jabat) messages between apps and wallets. While the receiver is
away, it keeps a message in memory for minutes, or for 24 hours at most. It cannot read messages, stores
nothing on disk and writes no logs about its clients. Experimental and not audited.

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

| Variable                | Default                          | Meaning                                                                 |
| ----------------------- | -------------------------------- | ----------------------------------------------------------------------- |
| `HOST`                  | `127.0.0.1`, in Docker `0.0.0.0` | Address to listen on                                                    |
| `PORT`                  | `8787`                           | Port to listen on                                                       |
| `CLIENT_ADDRESS_HEADER` |                                  | Header in which your proxy passes on the client's IP address, see below |

`GET /health` answers with status 200 while the relay is running.

## Make it public

- **Put it behind a proxy that terminates TLS.** Clients refuse `ws://`, except on localhost.
- **Tell it where the client's address is.** The relay limits what each IP address can do. Behind a proxy,
  all connections seem to come from the proxy, so everyone would share one limit. Set
  `CLIENT_ADDRESS_HEADER` to the header that your proxy sets, often `x-real-ip`. Do this only if the proxy
  overwrites the header and is the only way in. Otherwise clients can invent addresses.
- **Run a single instance.** Relays do not share messages, so both sides have to reach the same process.
  Do not let an old and a new version overlap during a deployment.
- **Expect a restart to lose waiting messages.** Sessions survive it. A request that was waiting for a
  wallet has to be made again.

### On Railway

Create a service from this repository, and set:

| Setting                            | Value                       |
| ---------------------------------- | --------------------------- |
| Variable `RAILWAY_DOCKERFILE_PATH` | `packages/relay/Dockerfile` |
| Variable `CLIENT_ADDRESS_HEADER`   | `x-real-ip`                 |
| Health check path                  | `/health`                   |
| Replicas                           | 1, in one region            |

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
