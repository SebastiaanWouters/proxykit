import { afterEach, describe, expect, test } from "bun:test";
import { buildReleaseArtifacts } from "../../scripts/build-release";
import { cleanupTestArtifacts, resolveFromImportMeta } from "./test-utils";

const packageRoot = resolveFromImportMeta(import.meta.url, "../../");
let releaseReady: Promise<Awaited<ReturnType<typeof buildReleaseArtifacts>>> | undefined;

function toHex(buffer: ArrayBuffer) {
  return Array.from(new Uint8Array(buffer), (value) => value.toString(16).padStart(2, "0")).join("");
}

async function sha256(path: string) {
  return toHex(await crypto.subtle.digest("SHA-256", await Bun.file(path).arrayBuffer()));
}

async function ensureReleaseBuild() {
  releaseReady ??= buildReleaseArtifacts({ packageRoot });
  return releaseReady;
}

async function expectReleaseBuildFailure(outputDir: string, expectedMessage: string) {
  expect.assertions(1);

  try {
    await buildReleaseArtifacts({
      packageRoot,
      outputDir,
    });
  } catch (error) {
    expect(error instanceof Error ? error.message : String(error)).toContain(expectedMessage);
  }
}

afterEach(async () => {
  await cleanupTestArtifacts();
});

describe("release build automation", () => {
  test("build:release creates versioned binary artifacts with checksums", async () => {
    const result = await ensureReleaseBuild();
    const manifest = (await Bun.file(result.manifestPath).json()) as {
      version: string;
      platform: string;
      files: {
        binary: { path: string; sha256: string };
        archive: { path: string; sha256: string };
        checksums: { path: string };
      };
    };
    const checksums = await Bun.file(result.checksumsPath).text();
    const archiveEntries = (await Bun.$`tar -tzf ${result.archivePath}`.text())
      .split("\n")
      .filter(Boolean);
    const expectedBinaryPath = `${result.artifactBaseName}/${process.platform === "win32" ? "proxykit.exe" : "proxykit"}`;

    expect(await Bun.file(result.stagedBinaryPath).exists()).toBe(true);
    expect(await Bun.file(result.archivePath).exists()).toBe(true);
    expect(manifest.platform).toBe(`${process.platform}-${process.arch}`);
    expect(manifest.files.binary.path).toBe(expectedBinaryPath);
    expect(manifest.files.archive.path).toBe(`${result.artifactBaseName}.tar.gz`);
    expect(manifest.files.binary.sha256).toBe(await sha256(result.stagedBinaryPath));
    expect(manifest.files.archive.sha256).toBe(await sha256(result.archivePath));
    expect(checksums).toBe(
      `${manifest.files.binary.sha256}  ${manifest.files.binary.path}\n${manifest.files.archive.sha256}  ${manifest.files.archive.path}\n`,
    );
    expect(archiveEntries).toContain(expectedBinaryPath);
  }, 120_000);

  test("build:release rejects output directories outside the package root", async () => {
    await expectReleaseBuildFailure("../outside-release", "must stay inside");
  }, 120_000);

  test("build:release rejects output directories that overlap compiled artifacts", async () => {
    await expectReleaseBuildFailure("dist", "cannot overlap the compiled binary path");
  }, 120_000);

  test("build:release rejects output directories nested inside compiled artifacts", async () => {
    await expectReleaseBuildFailure("dist/compiled/release", "cannot overlap the compiled binary path");
  }, 120_000);

  test("build:release rejects symlinked output paths", async () => {
    const symlinkPath = `${packageRoot}/.tmp/release-link`;

    await Bun.$`mkdir -p ${packageRoot}/.tmp`;
    await Bun.$`rm -rf ${symlinkPath}`;
    await Bun.$`ln -s /tmp ${symlinkPath}`;

    try {
      await expectReleaseBuildFailure(".tmp/release-link/output", "cannot pass through symlinked paths");
    } finally {
      await Bun.$`rm -rf ${symlinkPath}`;
    }
  }, 120_000);
});
