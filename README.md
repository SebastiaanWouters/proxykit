# motis-proxy

Simple Bun-based reverse proxy.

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
```

The proxy listens on port `9642` by default.

## Run

Start in watch mode:

```bash
bun run dev
```

Start without watch mode:

```bash
bun run start
```
