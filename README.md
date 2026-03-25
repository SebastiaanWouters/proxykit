# motis-proxy

Config-first Bun reverse proxy with typed request/response hooks.

## Install

```bash
bun install
```

## Create `proxykit.config.ts`

```ts
import { defineConfig, defineResponseHook, replaceResponse, unsafeJson } from "./src";

export default defineConfig({
  target: "http://localhost:3000",
  server: {
    port: 9642,
    upstreamTimeoutMs: 30_000,
    slowRequestMs: 1_000,
    trustForwardHeaders: "auto",
  },
  logs: {
    enabled: true,
    dir: ".evlog/logs",
    retention: 31,
    pretty: false,
  },
  hooks: [
    defineResponseHook<{ items: unknown[] }>({
      name: "empty-items-to-404",
      requestMatch: ({ request }) => new URL(request.url).pathname === "/api/items",
      parse: unsafeJson<{ items: unknown[] }>(),
      transform: ({ body, response }) => {
        if (body.items.length > 0) {
          return undefined;
        }

        return replaceResponse(response, {
          status: 404,
          body: JSON.stringify({ message: "Not found" }),
          headers: {
            "content-type": "application/json; charset=utf-8",
          },
        });
      },
    }),
  ],
});
```

You can also load hooks from a directory:

```ts
import { defineConfig } from "./src";

export default defineConfig({
  target: "http://localhost:3000",
  hooksDir: "./hooks",
});
```

`hooksDir` hooks load first in stable relative-path order, then explicit `hooks` are appended in config order.

## Commands

Validate config and hooks:

```bash
bun run validate
```

Run the proxy:

```bash
bun run serve
```

Run in watch mode during development:

```bash
bun run dev
```

## Current public helpers

```ts
import {
  defineConfig,
  defineRequestHook,
  defineResponseHook,
  replaceRequest,
  replaceResponse,
  unsafeJson,
} from "./src";
```

## Notes

- `target` must be an origin only, for example `http://localhost:3000`.
- Relative `hooksDir` and `logs.dir` paths resolve from the config file directory.
- Logging uses `evlog` and is skipped entirely when `logs.enabled` is `false`.
