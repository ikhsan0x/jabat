# @jabat/relay

Forwards encrypted [Jabat](../../README.md) messages between apps and wallets. It keeps no
messages and writes no logs about its clients. Experimental and not audited.

From a checkout of this repository, after `pnpm build`:

```bash
HOST=0.0.0.0 PORT=8787 node packages/relay/dist/cli.js
```

| Variable | Default     | Meaning                                                               |
| -------- | ----------- | --------------------------------------------------------------------- |
| `HOST`   | `127.0.0.1` | Address to listen on. The default is reachable from this machine only |
| `PORT`   | `8787`      | Port to listen on                                                     |

`GET /health` answers with status 200 while the relay is running.

## Before you make it public

- Put it behind a reverse proxy that terminates TLS. Clients refuse `ws://`, except on localhost.
- Add rate limiting there. The relay limits frame size and topics per client, but not how often a
  client connects or sends.
- Run a single instance. Relays do not share topics, so both peers must reach the same process.

`startRelay` offers the same server, and its limits, from code.
