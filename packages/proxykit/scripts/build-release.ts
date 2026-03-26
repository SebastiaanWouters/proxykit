import { chmod, copyFile, lstat, mkdir, realpath, rm } from "node:fs/promises";
import { basename, join, relative, resolve } from "node:path";

interface PackageJson {
  name: string;
  version: string;
}

function parseArgs(argv: string[]) {
  const options: { outputDir?: string } = {};

  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];

    if (argument === "--output-dir") {
      const value = argv[index + 1];
      if (!value) {
        throw new Error("--output-dir requires a value.");
      }

      options.outputDir = value;
      index += 1;
      continue;
    }

    throw new Error(`Unknown argument: ${argument}`);
  }

  return options;
}

function formatPlatform() {
  return `${process.platform}-${process.arch}`;
}

function toHex(buffer: ArrayBuffer) {
  return Array.from(new Uint8Array(buffer), (value) => value.toString(16).padStart(2, "0")).join("");
}

function isSameOrWithinPath(basePath: string, candidatePath: string) {
  const pathRelative = relative(basePath, candidatePath);
  return pathRelative === "" || (!pathRelative.startsWith("..") && pathRelative !== ".");
}

async function assertNoSymlinkSegments(packageRoot: string, outputAbsolute: string) {
  const outputRelative = relative(packageRoot, outputAbsolute);

  if (outputRelative === "" || outputRelative === ".") {
    throw new Error(`Release output directory must stay inside ${packageRoot}. Received: ${outputAbsolute}`);
  }

  let currentPath = packageRoot;

  for (const segment of outputRelative.split(/[\\/]/u).filter(Boolean)) {
    currentPath = join(currentPath, segment);

    let stats;

    try {
      stats = await lstat(currentPath);
    } catch {
      continue;
    }
    if (stats.isSymbolicLink()) {
      throw new Error(`Release output directory cannot pass through symlinked paths: ${currentPath}`);
    }
  }
}

async function assertSafeOutputDir(packageRoot: string, outputDir: string) {
  const packageRootReal = await realpath(packageRoot);
  const outputAbsolute = resolve(packageRootReal, outputDir);
  const outputRelative = relative(packageRootReal, outputAbsolute);

  if (outputRelative === "" || outputRelative === "." || outputRelative.startsWith("..")) {
    throw new Error(`Release output directory must stay inside ${packageRootReal}. Received: ${outputDir}`);
  }

  await assertNoSymlinkSegments(packageRootReal, outputAbsolute);

  const compiledRoot = join(packageRootReal, "dist/compiled");
  if (isSameOrWithinPath(outputAbsolute, compiledRoot) || isSameOrWithinPath(compiledRoot, outputAbsolute)) {
    throw new Error(
      `Release output directory cannot overlap the compiled binary path (${compiledRoot}). Received: ${outputAbsolute}`,
    );
  }

  return outputAbsolute;
}

async function sha256(path: string) {
  const bytes = await Bun.file(path).arrayBuffer();
  return toHex(await crypto.subtle.digest("SHA-256", bytes));
}

async function readPackageJson(path: string): Promise<PackageJson> {
  const file = Bun.file(path);
  const parsed = await file.json();

  if (
    typeof parsed !== "object" ||
    parsed === null ||
    typeof parsed.name !== "string" ||
    typeof parsed.version !== "string"
  ) {
    throw new Error(`Invalid package metadata in ${path}`);
  }

  return parsed satisfies PackageJson;
}

async function ensureBuildArtifacts(packageRoot: string) {
  await Bun.$`bun run build`.cwd(packageRoot);
  await Bun.$`bun run build:binary`.cwd(packageRoot);
}

async function resolveCompiledBinaryPath(packageRoot: string) {
  const candidates = [
    join(packageRoot, "dist/compiled/proxykit"),
    join(packageRoot, "dist/compiled/proxykit.exe"),
  ];

  for (const candidate of candidates) {
    if (await Bun.file(candidate).exists()) {
      return candidate;
    }
  }

  throw new Error(`Could not find compiled proxykit binary. Tried: ${candidates.join(", ")}`);
}

async function createReleaseArtifacts(options: { packageRoot: string; outputDir: string }) {
  const packageJson = await readPackageJson(join(options.packageRoot, "package.json"));
  const binaryPath = await resolveCompiledBinaryPath(options.packageRoot);
  const releaseRoot = await assertSafeOutputDir(options.packageRoot, options.outputDir);
  const platform = formatPlatform();
  const binaryName = process.platform === "win32" ? "proxykit.exe" : "proxykit";
  const artifactBaseName = `${packageJson.name}-v${packageJson.version}-${platform}`;
  const stagedDirectory = join(releaseRoot, artifactBaseName);
  const stagedBinaryPath = join(stagedDirectory, binaryName);
  const archivePath = join(releaseRoot, `${artifactBaseName}.tar.gz`);

  await rm(releaseRoot, { force: true, recursive: true });
  await mkdir(stagedDirectory, { recursive: true });
  await copyFile(binaryPath, stagedBinaryPath);

  if (process.platform !== "win32") {
    await chmod(stagedBinaryPath, 0o755);
  }

  await Bun.$`tar -czf ${archivePath} -C ${releaseRoot} ${artifactBaseName}`;

  const binarySha = await sha256(stagedBinaryPath);
  const archiveSha = await sha256(archivePath);
  const checksumsPath = join(releaseRoot, "SHA256SUMS");
  const manifestPath = join(releaseRoot, "manifest.json");

  await Bun.write(
    checksumsPath,
    `${binarySha}  ${artifactBaseName}/${basename(stagedBinaryPath)}\n${archiveSha}  ${basename(archivePath)}\n`,
  );

  await Bun.write(
    manifestPath,
    JSON.stringify(
      {
        name: packageJson.name,
        version: packageJson.version,
        platform,
        generatedAt: new Date().toISOString(),
        files: {
          binary: {
            path: `${artifactBaseName}/${basename(stagedBinaryPath)}`,
            sha256: binarySha,
          },
          archive: {
            path: basename(archivePath),
            sha256: archiveSha,
          },
          checksums: {
            path: basename(checksumsPath),
          },
        },
      },
      null,
      2,
    ),
  );

  return {
    artifactBaseName,
    archivePath,
    checksumsPath,
    manifestPath,
    releaseRoot,
    stagedBinaryPath,
  };
}

export async function buildReleaseArtifacts(options: { packageRoot?: string; outputDir?: string } = {}) {
  const packageRoot = options.packageRoot ?? resolve(import.meta.dir, "..");
  const outputDir = options.outputDir ?? "dist/release";

  await assertSafeOutputDir(packageRoot, outputDir);
  await ensureBuildArtifacts(packageRoot);
  return createReleaseArtifacts({ packageRoot, outputDir });
}

if (import.meta.main) {
  try {
    const args = parseArgs(Bun.argv.slice(2));
    const result = await buildReleaseArtifacts({ outputDir: args.outputDir });

    console.log(`Release artifacts written to ${result.releaseRoot}`);
    console.log(`- binary: ${result.stagedBinaryPath}`);
    console.log(`- archive: ${result.archivePath}`);
    console.log(`- checksums: ${result.checksumsPath}`);
    console.log(`- manifest: ${result.manifestPath}`);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
}
