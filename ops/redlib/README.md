# Private Redlib

A single-user [Redlib](https://github.com/redlib-org/redlib) instance that
turns Reddit subreddits into RSS for WOS.

- `http://127.0.0.1:8096/r/<subreddit>.rss?sort=new` — newest posts
- `http://127.0.0.1:8096/settings` — health surface

The image is built from the pinned Redlib `v0.40.0` release and verified by
SHA-256 in the Dockerfile. It is intentionally bound to loopback.

## Running

```sh
cp ops/redlib/.env.example ops/redlib/.env
make redlib-up
make redlib-health
curl -fsS "http://127.0.0.1:8096/r/selfhosted.rss?sort=new" | head -30
```

`make redlib-build` builds only; `make redlib-up` builds and starts;
`make redlib-down` stops it; `make redlib-logs` follows logs.

## Pointing WOS at it

WOS defaults to the local instance first, then a public fallback:

```text
WOS_REDLIB_INSTANCES=http://127.0.0.1:8096,https://redlib.hbubli.cc
```

Set `WOS_REDLIB_URL` in the root `.env` if you change `REDLIB_PORT`.
The fallback is useful where the local host is blocked by Reddit; the local
instance is preferred whenever it can serve RSS.

## RSS caveat

Redlib's RSS support depends on `REDLIB_ENABLE_RSS=on` and on Redlib's
Reddit access. If the feed returns HTML or an error, check the container logs and the Redlib release. A `500` with `Status code: 403 Forbidden` in the logs means Reddit is blocking this host's IP: Redlib needs a network/proxy with Reddit access before its RSS can work. The WOS connector treats a
failed feed as a normal source error; the collector records it in source
health.

## Reddit 403 / proxy

If `/r/<sub>.rss` returns `500` and the logs show `Status code: 403 Forbidden`,
Reddit is blocking this host's IP. Put an outbound proxy in
`ops/redlib/.env` (`HTTP_PROXY`, `HTTPS_PROXY`, or `ALL_PROXY`), then rebuild
and restart. Redlib uses the standard proxy environment variables.

## Updating

Change `REDLIB_VERSION` and the checksum/target in the Dockerfile together,
then rebuild:

```sh
make redlib-build
make redlib-up
```
