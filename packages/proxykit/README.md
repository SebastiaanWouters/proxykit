# proxykit

Config-first Bun reverse proxy with typed request and response hooks.

## Install the Linux binary

```bash
curl -fsSL https://raw.githubusercontent.com/sebastiaanwouters/proxykit/master/scripts/install-proxykit.sh | bash
```

Pin a version:

```bash
curl -fsSL https://raw.githubusercontent.com/sebastiaanwouters/proxykit/master/scripts/install-proxykit.sh | PROXYKIT_VERSION=v0.2.1 bash
```

By default this installs `proxykit` to `~/.local/bin`.
Set `PROXYKIT_INSTALL_DIR` to choose a different location.

## Install for authoring

Install `proxykit` in a consumer project when you want typed `proxykit.config.ts` and hook files:

```bash
bun init -y
bun add -d typescript proxykit
```

Create a starter config in the current directory:

```bash
proxykit init
```

That writes a minimal `proxykit.config.ts` with a commented `target` example and leaves optional settings like `server`, `logs`, and `hooksDir` out until you actually need them.

## `proxykit.config.ts`

```ts
import {
  defineConfig,
  defineResponseHook,
  replaceResponse,
  unsafeJson,
} from "proxykit";

export default defineConfig({
  target: "http://localhost:3000",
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

Or load hooks from a directory:

```ts
import { defineConfig } from "proxykit";

export default defineConfig({
  target: "http://localhost:3000",
  hooksDir: "./hooks",
});
```

`hooksDir` hooks load first in stable relative-path order, then explicit `hooks` are appended in config order.

## Runtime

The preferred runtime artifact is the compiled binary.
Build it in this package with:

```bash
bun run build:binary
```

Then run:

```bash
./dist/compiled/proxykit validate --config /path/to/proxykit.config.ts
./dist/compiled/proxykit serve --config /path/to/proxykit.config.ts
```

If the binary is on `PATH`:

```bash
proxykit --version
proxykit init
proxykit validate
proxykit serve
```

Use the source CLI only for local repo development:

```bash
bun run dev
```

## Release

Build the release bundle with:

```bash
bun run build:release
```

That writes `dist/release/` with:

- a versioned binary directory
- a `.tar.gz` archive
- `SHA256SUMS`
- `manifest.json`

Linux release automation lives in `.github/workflows/proxykit-release.yml` and runs on `v*` tags.
See `docs/release.md` for details.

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

- `target` must be an origin such as `http://localhost:3000`
- relative `hooksDir` and `logs.dir` paths resolve from the config file directory
- missing `hooksDir` is valid
- logging uses `evlog` and is skipped when `logs.enabled` is `false`
