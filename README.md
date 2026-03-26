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
bun run app:basic:validate
bun run app:compile-config
```

`bun run proxykit:build:release` now produces a current-platform release bundle under `packages/proxykit/dist/release/` with a versioned binary directory, `.tar.gz` archive, `SHA256SUMS`, and `manifest.json`.

For repo automation, `.github/workflows/proxykit-release.yml` now builds Linux release artifacts from GitHub Actions and publishes GitHub Release assets on matching tag pushes. Multi-platform automation can be added later.

## Workspace pattern

The workspace root delegates package-owned commands with Bun filters.
For example, app config validation is routed through the `proxykit` workspace CLI instead of reaching into `node_modules` paths directly.

For runtime distribution, the current direction is binary-first: build the standalone CLI with `bun run proxykit:build:binary` or `bun run proxykit:build:release`, then run that artifact against a consumer project's `proxykit.config.ts`.
