import { afterEach, describe, expect, test } from "bun:test";
import { cleanupTestArtifacts, createTempDir, resolveFromImportMeta } from "./test-utils";

const workspaceRoot = resolveFromImportMeta(import.meta.url, "../../../../");
const installScriptPath = `${workspaceRoot}/scripts/install-proxykit.sh`;

function toHex(buffer: ArrayBuffer) {
  return Array.from(new Uint8Array(buffer), (value) => value.toString(16).padStart(2, "0")).join("");
}

async function sha256(path: string) {
  return toHex(await crypto.subtle.digest("SHA-256", await Bun.file(path).arrayBuffer()));
}

afterEach(async () => {
  await cleanupTestArtifacts();
});

describe("install script", () => {
  test("install-proxykit.sh has valid bash syntax", async () => {
    const result = await Bun.$`bash -n ${installScriptPath}`.quiet();
    expect(result.exitCode).toBe(0);
  });

  test("install-proxykit.sh exits cleanly after a successful install", async () => {
    const directory = await createTempDir();
    const releaseVersion = "v0.1.0";
    const assetBase = `proxykit-${releaseVersion}-linux-x64`;
    const stagedReleaseDirectory = `${directory}/release/${assetBase}`;
    const archivePath = `${directory}/${assetBase}.tar.gz`;
    const checksumsPath = `${directory}/SHA256SUMS`;
    const mockBinDirectory = `${directory}/mock-bin`;
    const installDirectory = `${directory}/install-bin`;

    await Bun.$`mkdir -p ${stagedReleaseDirectory} ${mockBinDirectory}`;
    await Bun.write(`${stagedReleaseDirectory}/proxykit`, "#!/usr/bin/env bash\necho proxykit mock\n");
    await Bun.$`chmod +x ${stagedReleaseDirectory}/proxykit`;
    await Bun.$`tar -czf ${archivePath} -C ${directory}/release ${assetBase}`;
    await Bun.write(checksumsPath, `${await sha256(archivePath)}  ${assetBase}.tar.gz\n`);

    await Bun.write(
      `${mockBinDirectory}/curl`,
      `#!/usr/bin/env bash
set -euo pipefail

out=""
url=""

while (($#)); do
  case "$1" in
    -o)
      out="$2"
      shift 2
      ;;
    http*)
      url="$1"
      shift
      ;;
    *)
      shift
      ;;
  esac
done

case "$url" in
  *"${assetBase}.tar.gz")
    cp "${archivePath}" "$out"
    ;;
  */SHA256SUMS)
    cp "${checksumsPath}" "$out"
    ;;
  *)
    printf 'unexpected curl url: %s\n' "$url" >&2
    exit 1
    ;;
esac
`,
    );
    await Bun.$`chmod +x ${mockBinDirectory}/curl`;

    const result = await Bun.$`env PATH=${`${mockBinDirectory}:${process.env.PATH ?? ""}`} PROXYKIT_INSTALL_DIR=${installDirectory} PROXYKIT_VERSION=${releaseVersion} CURL_BIN=curl bash ${installScriptPath}`
      .quiet()
      .nothrow();

    expect(result.exitCode).toBe(0);
    expect(await Bun.file(`${installDirectory}/proxykit`).exists()).toBe(true);
    expect(result.stderr.toString()).not.toContain("tmp_dir: unbound variable");
  });
});
