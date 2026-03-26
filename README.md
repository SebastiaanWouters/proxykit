# proxykit workspace

Workspace for `proxykit` and its consumer fixtures.

## Packages

- `packages/proxykit` — the product package
- `apps/basic` — basic consumer fixture
- `apps/compile-config` — compiled-CLI consumer fixture

## Common commands

```bash
bun run dev
bun run check
bun run test
bun run binary
bun run release
bun run app:basic:validate
bun run app:compile-config
```

- `bun run binary` builds the standalone CLI at `packages/proxykit/dist/compiled/proxykit`
- `bun run release` builds `packages/proxykit/dist/release/` with the binary, `.tar.gz`, `SHA256SUMS`, and `manifest.json`
- `.github/workflows/proxykit-release.yml` automates the Linux release flow on `v*` tags

## Install

```bash
curl -fsSL https://raw.githubusercontent.com/sebastiaanwouters/proxykit/master/scripts/install-proxykit.sh | bash
```
