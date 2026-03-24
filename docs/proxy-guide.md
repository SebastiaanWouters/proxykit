# Reverse Proxy Guide

This project is a small Bun-based reverse proxy.

The proxy sits between a client and an upstream server:

```txt
client -> motis-proxy -> upstream app
client <- motis-proxy <- upstream app
```

Its main job is to:

- accept an incoming HTTP request
- build a new upstream URL using a configured target origin
- forward the request body, method, path, and query string
- strip hop-by-hop headers that only apply to one network hop
- add a small set of forwarding headers so the upstream can understand the original request context
- stream the upstream response back to the client

## Scope

This implementation intentionally stays small and focused.

Current design goals:

- HTTP reverse proxying
- single configured upstream **origin**
- transparent request/response streaming
- correct header handling
- simple operational behavior

Out of scope for now:

- path-based target rewriting
- load balancing
- retries
- health checks
- websocket proxying
- redirect rewriting
- trusted proxy chain configuration

## Target origin only

`PROXY_TARGET_URL` is treated as an **origin**, not a base path.

Good examples:

```env
PROXY_TARGET_URL=http://localhost:3000
PROXY_TARGET_URL=https://api.internal
PROXY_TARGET_URL=http://127.0.0.1:8080
```

Rejected examples:

```env
PROXY_TARGET_URL=http://localhost:3000/base
PROXY_TARGET_URL=http://localhost:3000/base?x=1
```

Why:

- path-based targets introduce ambiguous join rules
- it becomes unclear how `/foo` should map onto `/base`
- origin-only routing keeps the proxy easy to understand and harder to misconfigure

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

## Request flow

For every request, the proxy should:

1. parse the incoming request URL
2. build the upstream URL from `targetOrigin + pathname + search`
3. determine the client IP from the socket address, not from the request URL
4. build a safe upstream header set
5. forward the request to the upstream with streaming
6. build a safe downstream response header set
7. stream the response back to the client

## Header model: end-to-end vs hop-by-hop

A reverse proxy must distinguish between two classes of headers.

### End-to-end headers

These describe the actual HTTP message and should usually be forwarded.

Examples:

- `authorization`
- `content-type`
- `cookie`
- `accept`
- `accept-language`
- `accept-encoding`
- `user-agent`

### Hop-by-hop headers

These only apply to a single connection between two direct peers and must not be forwarded unchanged.

Examples:

- `connection`
- `keep-alive`
- `proxy-authenticate`
- `proxy-authorization`
- `te`
- `trailer`
- `transfer-encoding`
- `upgrade`

Also, any header named inside the `Connection` header becomes hop-by-hop for that request/response and must be stripped too.

Example:

```http
Connection: keep-alive, x-foo
X-Foo: bar
```

Both `Connection` and `X-Foo` must be removed before forwarding.

## Forwarding headers

The proxy should send a small set of forwarding headers to help the upstream understand the original external request.

### `X-Forwarded-For`

Carries the original client IP chain.

Important rule:

- always start from the actual socket peer IP
- do not derive client identity from the request URL
- only trust inbound `X-Forwarded-*` headers when the direct sender is a trusted proxy

This project supports three trust modes via `PROXY_TRUST_FORWARD_HEADERS`:

- `auto` (default): trust inbound `X-Forwarded-*` only when the direct peer looks like a local/private proxy
- `true`: always trust inbound `X-Forwarded-*`
- `false`: never trust inbound `X-Forwarded-*`

In `auto` mode, the proxy works well both:

- directly exposed to clients, where socket-derived values are safer
- behind Traefik or another internal reverse proxy, where forwarded headers usually carry the original external request context

### `X-Forwarded-Host`

The original host requested by the client.

Usually taken from the inbound `Host` header.

### `X-Forwarded-Proto`

The original scheme used by the client connection as seen by this proxy (`http` or `https`).

### `X-Forwarded-Port`

Optional but useful.

Contains the external port implied by the original request host/scheme.

## Host header strategy

This proxy rewrites the upstream `Host` header to the configured upstream host:

```txt
Host: <targetOrigin.host>
```

Why this is the default here:

- small and deterministic behavior
- matches the actual upstream destination
- works well for a single-origin reverse proxy
- upstream can still inspect the public-facing host through `X-Forwarded-Host`

A preserve-host mode can be added later if needed, but it is intentionally omitted for now to keep the implementation simple.

## Request body handling

The proxy should stream request bodies instead of buffering them fully in memory.

This keeps the proxy:

- lower latency
- more memory efficient
- more scalable under large uploads or high concurrency

`GET` and `HEAD` requests should not send a body upstream.

## Response body handling

The proxy should stream the upstream response body directly back to the client.

This avoids unnecessary buffering and preserves transparent behavior.

## Compression behavior

The proxy forwards `Accept-Encoding` and uses upstream fetch with:

```ts
decompress: false
```

Why:

- `Accept-Encoding` is an end-to-end negotiation header
- the proxy should stay transparent
- compressed upstream responses should pass through unchanged

## `Set-Cookie` handling

`Set-Cookie` is special.

An upstream response can legitimately contain multiple `Set-Cookie` headers. They must all be preserved individually.

Incorrect proxy behavior often collapses them into one header and breaks login/session handling.

For this reason, response header copying must special-case `Set-Cookie` and append every cookie value separately.

## Redirect behavior

The proxy uses manual redirect handling when talking to the upstream.

That means upstream redirects are passed back to the client instead of being automatically followed by the proxy.

This is usually the right default for a transparent reverse proxy.

## Timeouts and cancellation

A robust proxy should not let upstream requests run forever.

This implementation should:

- abort upstream work if the client disconnects
- enforce a configurable upstream timeout

This avoids wasting resources on dead or hung requests.

## Trusted forwarded-header handling

When this proxy sits behind Traefik or another reverse proxy, the direct socket peer visible to Bun is often the proxy in front, not the real end user.

Because of that, the proxy keeps track of two useful network identities:

- `peerIp`: the immediate socket peer connected to Bun
- `clientIp`: the original client IP inferred from trusted `X-Forwarded-For` when allowed, otherwise the same as `peerIp`

When forwarded headers are trusted, the proxy preserves and extends the upstream-facing forwarding context:

- `X-Forwarded-For`: existing chain plus the direct peer IP
- `X-Forwarded-Host`: original external host
- `X-Forwarded-Proto`: original external scheme
- `X-Forwarded-Port`: original external port

When forwarded headers are not trusted, the proxy rebuilds those values from the direct request and socket context.

## Error behavior

If the upstream cannot be reached or the fetch fails, return:

```http
502 Bad Gateway
```

Include the `X-Request-Id` response header to aid tracing.

## Simplicity rules for this project

To keep the proxy clean, prefer these rules:

- target origin only
- overwrite inbound `X-Forwarded-*` headers
- rewrite `Host` to the upstream host
- forward `Accept-Encoding`
- strip hop-by-hop headers and `Connection`-listed headers
- preserve all `Set-Cookie` headers
- stream request and response bodies
- enforce timeout + cancellation
- stay HTTP-only until websocket support is explicitly needed

## Future extensions

Possible future features if requirements grow:

- trusted proxy configuration for safe forwarded-chain preservation
- `Forwarded` header support
- preserve-host mode
- websocket proxying
- `Location` header rewriting
- cookie domain/path rewriting
- retries / load balancing / health checks

For now, the best design is the smallest one that remains networking-correct.

## One-request walkthrough

This section explains what the improved proxy code does internally during one request.

Example setup:

```env
PROXY_TARGET_URL=http://backend.internal:3000
PROXY_PORT=9642
PROXY_UPSTREAM_TIMEOUT_MS=30000
```

Example client request:

```http
GET /users?page=2 HTTP/1.1
Host: app.example.com
User-Agent: curl/8.7.1
Accept: */*
Accept-Encoding: gzip, br
Cookie: session=abc
```

The proxy receives that request and processes it in this order.

### 1. Parse the incoming URL

The proxy creates a `URL` object from `request.url`.

This gives it access to:

- pathname: `/users`
- search: `?page=2`
- protocol as seen by Bun: usually `http:` or `https:`
- host information for the local proxy request

At this point, the proxy knows:

- what resource the client asked for
- what public host was requested
- what scheme Bun thinks the current request used

### 2. Build the upstream URL

The proxy does **not** reuse the inbound host.

Instead, it uses the configured upstream origin and combines it with the incoming path and query.

So:

```txt
configured target origin: http://backend.internal:3000
incoming pathname+search: /users?page=2
upstream URL:             http://backend.internal:3000/users?page=2
```

This is the core routing step.

### 3. Resolve the request ID

The proxy checks whether the client already sent `X-Request-Id`.

- if present, it keeps that value
- if missing, it generates a UUID

This request ID is attached to:

- logs
- the upstream request
- the downstream response

That makes one request traceable across proxy boundaries.

### 4. Determine the actual client IP

The proxy asks Bun for the real socket peer address using the server API.

This is important because the client IP must come from the network socket, not from:

- `request.url`
- `Host`
- an untrusted `X-Forwarded-For` header provided by the client

So if the client connected from `203.0.113.10`, the proxy uses that value.

### 5. Build upstream request headers

The proxy starts with the incoming headers, then rebuilds a safe outbound set.

It removes hop-by-hop headers such as:

- `connection`
- `keep-alive`
- `transfer-encoding`
- `upgrade`
- `proxy-authenticate`
- `proxy-authorization`
- `te`
- `trailer`

Then it also parses the inbound `Connection` header and removes any headers named there.

This prevents connection-specific metadata from leaking to the upstream.

After filtering, the proxy sets or overwrites the important forwarding headers.

#### `Host`

The outbound `Host` header becomes:

```http
Host: backend.internal:3000
```

This makes the upstream request match the configured destination.

#### `X-Forwarded-For`

If the inbound sender is trusted and already provided:

```http
X-Forwarded-For: 203.0.113.10
```

then the proxy extends the chain with its direct peer view, for example:

```http
X-Forwarded-For: 203.0.113.10, 10.0.0.4
```

If forwarded headers are not trusted, the proxy starts a new chain from the direct peer IP only.

#### `X-Forwarded-Host`

The proxy sets:

```http
X-Forwarded-Host: app.example.com
```

This tells the upstream what public host the client originally requested.

#### `X-Forwarded-Proto`

The proxy sets:

```http
X-Forwarded-Proto: http
```

or:

```http
X-Forwarded-Proto: https
```

depending on how the request reached the proxy.

#### `X-Forwarded-Port`

The proxy derives the external port from the inbound host/scheme and sends it if available.

Examples:

- `80` for standard HTTP
- `443` for standard HTTPS
- `9642` if a custom external port is explicitly present in the host header

#### `X-Request-Id`

The proxy sets the final request ID on the upstream request.

### 6. Decide whether a body should be forwarded

For `GET` and `HEAD`, the proxy sends no body.

For methods like:

- `POST`
- `PUT`
- `PATCH`
- `DELETE`

it forwards the incoming body stream directly to the upstream.

This keeps the proxy efficient and avoids unnecessary buffering.

### 7. Create the cancellation signal

The proxy combines:

- the client request abort signal
- the configured timeout signal

This means the upstream fetch is cancelled if:

- the client disconnects
- the upstream takes too long

This protects the proxy from hanging work.

### 8. Send the upstream request

The proxy performs `fetch(upstreamUrl, ...)` with:

- method
- rebuilt headers
- streamed body when allowed
- `redirect: "manual"`
- `decompress: false`
- combined abort signal

`redirect: "manual"` means upstream redirects are returned to the client instead of being auto-followed.

`decompress: false` means the proxy does not silently decode compressed upstream bodies.

### 9. Receive the upstream response

When the upstream replies, the proxy gets:

- status code
- status text
- response headers
- response body stream

Example:

```http
HTTP/1.1 200 OK
Content-Type: application/json
Set-Cookie: session=def; Path=/; HttpOnly
Set-Cookie: theme=dark; Path=/
```

### 10. Build downstream response headers

The proxy now rebuilds a safe response header set.

It removes hop-by-hop response headers and any headers named by the upstream `Connection` header.

Then it copies normal response headers.

For `Set-Cookie`, it does **not** collapse them.
Instead, it appends each cookie value individually so all cookies survive.

Finally, it adds:

```http
X-Request-Id: <request-id>
```

so the client can correlate the response with logs.

### 11. Stream the response back to the client

The proxy returns a new response using:

- upstream status
- upstream status text
- rebuilt headers
- upstream body stream

This means the proxy behaves mostly like a transparent courier.

If the upstream starts streaming a large response, the proxy streams it onward instead of waiting for the full body first.

### 12. Log the result

The proxy records:

- method
- path
- request ID
- upstream origin
- final status
- duration

It emits logs for failures and slow requests.

### 13. Handle failures

If the upstream fetch throws, times out, or is aborted in a way that prevents a valid upstream response, the proxy:

- logs the error
- returns `502 Bad Gateway`
- includes `X-Request-Id`

This gives the client a stable proxy-level failure response.

## Summary of the internal model

During one request, the proxy is basically doing this:

1. understand the inbound request
2. rebuild a clean outbound request for the upstream
3. stream it safely
4. rebuild a clean downstream response
5. stream it back
6. log what happened

That is the essence of a well-behaved simple reverse proxy.