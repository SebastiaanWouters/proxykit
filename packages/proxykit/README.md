# proxykit

Config-first Bun reverse proxy with typed request/response hooks.

## Install

For runtime use, the primary V1 path is the standalone compiled CLI binary.
Build it from this workspace package with:

```bash
bun run build:binary
```

If you also want the helper package for typed `proxykit.config.ts` and hook authoring in a consumer project:

```bash
bun init -y
bun add -d typescript proxykit
```

## Create `proxykit.config.ts`

```ts
import {
  defineConfig,
  defineResponseHook,
  replaceResponse,
  unsafeJson,
} from "proxykit";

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
import { defineConfig } from "proxykit";

export default defineConfig({
  target: "http://localhost:3000",
  hooksDir: "./hooks",
});
```

`hooksDir` hooks load first in stable relative-path order, then explicit `hooks` are appended in config order.

## Commands

Primary runtime flow with the compiled binary:

```bash
./dist/compiled/proxykit validate --config /path/to/proxykit.config.ts
./dist/compiled/proxykit serve --config /path/to/proxykit.config.ts
```

If the binary is on `PATH`, that becomes:

```bash
proxykit validate
proxykit serve
```

Run the source CLI in watch mode while developing this repo:

```bash
bun run dev
```

Build both the helper package output and a release-ready standalone runtime artifact bundle:

```bash
bun run build:release
```

That command writes release assets under `dist/release/`, including:

- a versioned directory containing the compiled `proxykit` binary
- a `.tar.gz` archive for the current platform
- `SHA256SUMS`
- `manifest.json`

This repo also includes GitHub Actions release automation via `.github/workflows/proxykit-release.yml`.
For now, that automated path targets Linux runners only.

See `docs/release.md` for the current release artifact layout and tag-driven workflow details.

## Public API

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

## JavaScript / JSDoc

```js
// @ts-check
import { defineConfig } from "proxykit";

/** @type {import("proxykit").ProxykitConfig} */
export default defineConfig({
  target: "http://localhost:3000",
});
```

## Notes

- `target` must be an origin only, for example `http://localhost:3000`.
- Relative `hooksDir` and `logs.dir` paths resolve from the config file directory.
- Missing `hooksDir` is valid and loads no hooks.
- Logging uses `evlog` and is skipped entirely when `logs.enabled` is `false`.
- `proxykit serve` and `proxykit validate` are the primary CLI commands, with the compiled binary as the preferred runtime distribution artifact.
