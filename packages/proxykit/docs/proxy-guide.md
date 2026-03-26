# Proxy Guide

`proxykit` is a Bun-based reverse proxy driven by `proxykit.config.ts`.

```txt
client -> proxykit -> upstream app
client <- proxykit <- upstream app
```

Its main job is to:

- accept an incoming HTTP request
- build a new upstream URL from the configured target origin plus the incoming pathname and query
- strip hop-by-hop headers
- add forwarding headers that preserve useful client/network context
- run typed request and response hooks
- stream the upstream response back to the client
- emit `evlog` events for failures and slow requests when logging is enabled

## Core model

The product is config-first.

```ts
import { defineConfig } from "proxykit";

export default defineConfig({
  target: "http://localhost:3000",
  hooksDir: "./hooks",
});
```

Hooks can come from:

- `hooksDir`
- explicit `hooks`
- or both

If both are present, `hooksDir` hooks load first in stable relative-path order and explicit hooks are appended after them.

## Target origin

`target` is treated as an origin, not a base path.

Valid examples:

```ts
"http://localhost:3000"
"https://api.internal"
"http://127.0.0.1:8080"
```

Rejected examples:

```ts
"http://localhost:3000/base"
"http://localhost:3000/base?x=1"
```

Upstream URL construction rule:

```txt
upstream URL = target origin + incoming pathname + incoming search
```

Example:

```txt
incoming request:  GET /users?page=2
configured origin: http://backend:3000
upstream request:  GET http://backend:3000/users?page=2
```

## CLI

The preferred V1 runtime artifact is the compiled binary.

Build it from this workspace package with:

```bash
bun run build:binary
```

Then run it against a consumer config:

```bash
./dist/compiled/proxykit validate --config /path/to/proxykit.config.ts
./dist/compiled/proxykit serve --config /path/to/proxykit.config.ts
```

If the binary is on `PATH`, that becomes:

```bash
proxykit init
proxykit validate
proxykit serve
```

`proxykit init` writes a minimal `proxykit.config.ts` into the current working directory with a commented `target` example. It intentionally leaves optional settings out so the starting config stays small.

When developing this repo itself, use the watch-enabled source script:

```bash
bun run dev
```

To build both the helper package output and a release-ready standalone runtime artifact bundle:

```bash
bun run build:release
```

This writes a current-platform release bundle under `dist/release/` with a versioned binary directory, `.tar.gz` archive, `SHA256SUMS`, and `manifest.json`.
See `./release.md` for the artifact layout.

## Hook model

Public imports come from the package root:

```ts
import {
  defineConfig,
  defineRequestHook,
  defineResponseHook,
  replaceRequest,
  replaceResponse,
  unsafeJson,
} from "proxykit";
```

### Request hooks

Request hooks can:

- rewrite path and query
- change headers
- optionally override the method
- replace the request via `replaceRequest(...)`

They may not change the request origin.

### Response hooks

Response hooks can:

- inspect metadata only
- transform responses
- parse JSON bodies with `parse(...)`
- replace responses via `replaceResponse(...)`

JSON response hooks should define `requestMatch(...)` so the runtime does not conservatively inspect every response body.

## Header behavior

### Hop-by-hop headers

The proxy strips connection-specific headers such as:

- `connection`
- `keep-alive`
- `proxy-authenticate`
- `proxy-authorization`
- `te`
- `trailer`
- `transfer-encoding`
- `upgrade`

It also removes any header named inside the `Connection` header.

### Forwarding headers

The proxy rewrites and maintains:

- `host`
- `x-forwarded-for`
- `x-forwarded-host`
- `x-forwarded-proto`
- `x-forwarded-port`
- `x-request-id`

`server.trustForwardHeaders` supports:

- `"auto"` - trust inbound forwarded headers only from local/private proxy peers
- `true` - always trust inbound forwarded headers
- `false` - never trust inbound forwarded headers

### `Set-Cookie`

Multiple `Set-Cookie` headers are preserved individually.

## Streaming and errors

- request bodies stream upstream when the HTTP method allows a body
- response bodies stream back downstream
- upstream redirects are passed through with `redirect: "manual"`
- upstream fetches use timeout + client abort signals
- failures return stable proxy responses:
  - `499` for client aborts
  - `504` for upstream timeouts
  - `502` for other upstream fetch failures

## Logging

Logging is configured in `proxykit.config.ts`.

```ts
logs: {
  enabled: true,
  dir: ".evlog/logs",
  retention: 31,
  pretty: false,
}
```

Notes:

- relative `logs.dir` resolves from the config file directory
- logging is skipped entirely when `enabled` is `false`
- slow requests and failures emit request-scoped log events

## Example request walkthrough

For a request like:

```http
GET /users?page=2 HTTP/1.1
Host: app.example.com
Accept-Encoding: gzip, br
Cookie: session=abc
```

with:

```ts
export default defineConfig({
  target: "http://backend.internal:3000",
})
```

`proxykit` will:

1. parse the incoming URL
2. build `http://backend.internal:3000/users?page=2`
3. derive or preserve request ID and forwarding context
4. apply matching request hooks
5. send the upstream request with rebuilt headers
6. apply matching response hooks
7. normalize downstream headers
8. stream the response back to the client
9. emit logs if the request failed or exceeded the slow-request threshold
