# Private Nitter

A single-user [Nitter](https://github.com/zedeus/nitter) instance that turns
x.com timelines into RSS, so WOS (and any local reader) can poll them without
an API key.

- `http://127.0.0.1:8095/<handle>/rss` — tweets
- `http://127.0.0.1:8095/<handle>/with_replies/rss` — tweets + replies
- `http://127.0.0.1:8095/<handle>/media/rss` — media only
- `http://127.0.0.1:8095/.health` — session and request counters

The route is `/<handle>/rss`, **no `@`** — matching what
`app/module/wos/sources/nitter.py` builds.

## Providing the session

Nitter reads X through the cookies of a real account. The cookie pair is the
credential; there is no API key and nothing in `.env`.

Create the file yourself, mode `0600`:

```sh
mkdir -p ops/nitter/secrets
printf '%s\n' '{"kind":"cookie","username":"x-lecture","id":"","auth_token":"…","ct0":"…"}' \
  > ops/nitter/secrets/sessions.jsonl
chmod 600 ops/nitter/secrets/sessions.jsonl
```

Both `auth_token` and `ct0` come from the same logged-in browser session
(x.com → DevTools → Application → Cookies). Requirements, all of them load-
bearing:

| Field | Why |
|---|---|
| `kind: "cookie"` | It defaults to `"oauth"` when absent, and an OAuth session with no token fails. |
| `auth_token` | Identifies the account. |
| `ct0` | Sent as `x-csrf-token` **and** inside the cookie header. Missing it raises what looks like a rate-limit error (`Empty cookie credentials`). |
| `id` | Not part of twitter, auth, just nitter.|

`ops/nitter/secrets/` is git-ignored. Never commit it, never paste it into CI.

## Running

```sh
cp ops/nitter/.env.example ops/nitter/.env   # NITTER_PORT=8095
make nitter-config                           # generates nitter.conf (hmacKey)
make nitter-up
make nitter-health
curl -s http://127.0.0.1:8095/<handle>/rss | head -30
```

Confirm the session was accepted:

```sh
docker logs nitter 2>&1 | grep sessions
# [sessions] successfully added 1 valid account sessions
```

`make nitter-down` stops both containers; the Redis volume survives.

## Pointing WOS at it

Two ways, and the second wins:

1. **Operator default** — `WOS_NITTER_INSTANCES=http://127.0.0.1:8095,nitter.net`
   in `.env` (loaded at import time, so it needs a restart).
2. **Settings page** — WOS → *Settings* → *Nitter instances* → add
   `http://127.0.0.1:8095` → *Save instances*. Stored in the `wos` CouchDB
   (`SETTINGS` doc), applied to the adapter immediately, no restart.

Resolution is `config/seed.json` → `WOS_NITTER_INSTANCES` → Settings, and the
badge on the card says which layer answered. The scheme is load-bearing: bare
hosts default to `https`, so a loopback instance **must** keep `http://`.

## Traps

1. **The session file must exist before `docker compose up`.** Otherwise Docker
   creates a *directory* in its place and the container dies with
   `not a directory: Are you trying to mount a directory onto a file`.
   `make nitter-up` refuses to start without a non-empty session file.
2. **No session, or a malformed one, looks like rate limiting.**
   `[sessions] Empty cookie credentials` then a `rateLimitError`. Check the file
   before suspecting X.
3. **`ct0` expires long before `auth_token`.** A feed that goes silent is
   usually a stale session, not a suspended account: re-read both cookies.
4. **If a fresh session still 403s**, set `disableTid = true` in `nitter.conf`
   and `make nitter-up` again. That is upstream's documented escape hatch for
   cookie auth.

## Maintenance

Upstream was archived on 2026-10-09 after a cease-and-desist from X Corp., so
this image is frozen at that date. When X changes an endpoint the feed will go
empty and there is no upstream fix.

The successor to watch is
[`xiaoY233/nitter`](https://github.com/xiaoY233/nitter) — same code continued,
same RSS routes, same `sessions.jsonl` format, plus REST/MCP. Swapping the
`image:` line in `compose.yml` is the entire migration; nothing here depends on
image internals beyond `NITTER_CONF_FILE` and `NITTER_SESSIONS_FILE`.

Account risk is real: X may lock or suspend an account driven this way. Use one
you can afford to lose, keep the port on localhost, and don't raise
`maxConcurrentReqs`.
