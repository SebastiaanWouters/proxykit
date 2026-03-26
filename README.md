# motis-proxy workspace

Workspace for the `proxykit` package and consumer apps.

## Packages

- `packages/proxykit` — publishable Bun reverse proxy package
- `apps/basic` — basic consumer example
- `apps/compile-config` — compiled CLI consumer example

## Common commands

```bash
bun run build
bun run test
bun run check
bun run dev
bun run proxykit:build:binary
bun run proxykit:build:release
bun run proxykit:pack
bun run app:basic:validate
bun run app:compile-config
```

## Workspace pattern

The workspace root delegates package-owned commands with Bun filters.
For example, app config validation is routed through the `proxykit` workspace CLI instead of reaching into `node_modules` paths directly.

For runtime distribution, the current direction is binary-first: build the standalone CLI with `bun run proxykit:build:binary` or `bun run proxykit:build:release`, then run that artifact against a consumer project's `proxykit.config.ts`.
