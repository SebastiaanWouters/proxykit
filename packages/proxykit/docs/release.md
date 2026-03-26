# Release Artifacts

`proxykit` is binary-first at runtime.
The current repo workflow produces release assets from the package workspace with:

```bash
bun run build:release
```

## Output layout

The command writes artifacts under `packages/proxykit/dist/release/`.
For the current platform, the layout is:

```txt
dist/release/
  proxykit-v<version>-<platform>/
    proxykit
  proxykit-v<version>-<platform>.tar.gz
  SHA256SUMS
  manifest.json
```

Example platform suffixes:

- `linux-x64`
- `darwin-arm64`

## Files

### Versioned binary directory

Contains the compiled standalone `proxykit` executable for the current platform.
This is the simplest artifact to unpack into Docker images or internal deployment bundles.

### `.tar.gz` archive

Archive form of the same versioned binary directory.
Useful for GitHub Releases or other artifact stores.

### `SHA256SUMS`

Contains SHA-256 checksums for:

- the compiled binary inside the versioned directory
- the `.tar.gz` archive

### `manifest.json`

Machine-readable metadata describing:

- package name
- package version
- current platform
- generated file paths
- SHA-256 values for the binary and archive

## Typical release flow

### Local

From the workspace root:

```bash
bun run proxykit:build:release
```

Or from the package workspace:

```bash
cd packages/proxykit
bun run build:release
```

Then publish or upload the generated `dist/release/` contents for the target environment.

### GitHub Actions automation

This repo now includes `.github/workflows/proxykit-release.yml`.
For now, the automated release path is Linux-only and runs on `ubuntu-latest`.

It can be triggered by:

- a manual `workflow_dispatch`
- pushing a tag that matches `proxykit-v*`

For tag-driven releases, the workflow also verifies that the pushed tag exactly matches `proxykit-v<version>` from `packages/proxykit/package.json`.

The workflow will:

1. install dependencies with Bun
2. run `bun run --filter proxykit check`
3. run `bun run --filter proxykit test`
4. run `bun run proxykit:build:release`
5. upload the generated `packages/proxykit/dist/release/` bundle as a workflow artifact
6. on tag pushes, attach the `.tar.gz`, `SHA256SUMS`, and `manifest.json` files to a GitHub Release

## Custom output directory

The release script also supports:

```bash
bun scripts/build-release.ts --output-dir dist/custom-release
```

For safety, `--output-dir` must stay inside the package workspace directory, must not overlap `dist/compiled`, and must not traverse symlinked path segments.
