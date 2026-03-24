# motis-proxy

Simple Bun-based reverse proxy.

See `docs/proxy-guide.md` for a detailed guide on how this proxy handles forwarding, headers, URLs, and reverse-proxy networking basics.

## Install

```bash
bun install
```

## Configure

Copy `.env.example` to `.env` and update the values:

```bash
cp .env.example .env
```

Example:

```env
PROXY_TARGET_URL=http://localhost:3000
PROXY_PORT=9642
PROXY_UPSTREAM_TIMEOUT_MS=30000
PROXY_TRUST_FORWARD_HEADERS=auto
```

`PROXY_TARGET_URL` must be an upstream **origin** only (`http://host:port`), not a path-based URL.

`PROXY_TRUST_FORWARD_HEADERS` supports:
- `auto` (default): trust inbound `X-Forwarded-*` only when the direct peer looks like a private/local proxy
- `true`: always trust inbound `X-Forwarded-*`
- `false`: never trust inbound `X-Forwarded-*`

The proxy listens on port `9642` by default.

## Logging

The proxy uses `evlog` with Bun and writes newline-delimited JSON logs to daily files in:

```txt
.evlog/logs/
```

Current hardcoded behavior:
- one log file per day
- retain up to 31 log files
- no request/response body logging
- only log slow requests (`>= 1000ms`) and error responses (`>= 400`)
- preserve incoming `x-request-id` or generate one and forward it upstream
- include `x-request-id` on proxy responses

## Run

Start in watch mode:

```bash
bun run dev
```

Start without watch mode:

```bash
bun run start
```
