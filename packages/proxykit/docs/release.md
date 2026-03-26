# Release

`proxykit` ships as a compiled CLI binary.

## Install

Latest Linux binary:

```bash
curl -fsSL https://raw.githubusercontent.com/sebastiaanwouters/proxykit/master/scripts/install-proxykit.sh | bash
```

Specific version:

```bash
curl -fsSL https://raw.githubusercontent.com/sebastiaanwouters/proxykit/master/scripts/install-proxykit.sh | PROXYKIT_VERSION=v0.2.0 bash
```

The installer currently supports Linux x64 and installs to `~/.local/bin` by default.
Override with `PROXYKIT_INSTALL_DIR=/your/bin/dir`.

## Local release build

From the workspace root:

```bash
bun run release
```

Or from `packages/proxykit`:

```bash
bun run build:release
```

This writes `dist/release/` with:

```txt
dist/release/
  proxykit-v<version>-<platform>/
    proxykit
  proxykit-v<version>-<platform>.tar.gz
  SHA256SUMS
  manifest.json
```

Files:

- versioned binary directory — unpacked standalone executable
- `.tar.gz` — archive for uploads and downloads
- `SHA256SUMS` — checksums for the binary and archive
- `manifest.json` — machine-readable release metadata

## GitHub Actions

The repo includes `.github/workflows/proxykit-release.yml`.
For now it is Linux-only.

It runs on:

- manual `workflow_dispatch`
- tag pushes matching `v*`

For tag-driven releases, the tag must exactly match `v<version>` from `packages/proxykit/package.json`.

The workflow:

1. installs dependencies
2. runs checks and tests
3. builds the release bundle
4. uploads `packages/proxykit/dist/release/` as a workflow artifact
5. on tag pushes, attaches the archive, checksums, and manifest to the GitHub Release

## Custom output directory

```bash
bun scripts/build-release.ts --output-dir dist/custom-release
```

`--output-dir` must stay inside the package directory, must not overlap `dist/compiled`, and must not traverse symlinked path segments.
