import { describe, expect, test } from "bun:test";
import { resolveFromImportMeta } from "./test-utils";

const workspaceRoot = resolveFromImportMeta(import.meta.url, "../../../../");
const installScriptPath = `${workspaceRoot}/scripts/install-proxykit.sh`;

describe("install script", () => {
  test("install-proxykit.sh has valid bash syntax", async () => {
    const result = await Bun.$`bash -n ${installScriptPath}`.quiet();
    expect(result.exitCode).toBe(0);
  });
});
