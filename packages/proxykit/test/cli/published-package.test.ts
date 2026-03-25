import { afterEach, describe, expect, test } from "bun:test";
import {
  cleanupTestArtifacts,
  createTempDir,
  getFreePort,
  joinPath,
  resolveFromImportMeta,
  trackChildProcess,
  waitForProxy,
  writeFile,
} from "./test-utils";

const packageRoot = resolveFromImportMeta(import.meta.url, "../../");
let packedArtifactReady: Promise<string> | undefined;

async function ensurePackedArtifact() {
  packedArtifactReady ??= (async () => {
    const packDirectory = await createTempDir();
    const tarballPath = joinPath(packDirectory, "proxykit.tgz");
    await Bun.$`bun run build`.cwd(packageRoot).quiet();
    await Bun.$`bun pm pack --filename ${tarballPath} --ignore-scripts`
      .cwd(packageRoot)
      .quiet();
    return tarballPath;
  })();

  return await packedArtifactReady;
}

async function createPackedConsumerProject(files: Record<string, string>) {
  const directory = await createTempDir();

  for (const [relativePath, content] of Object.entries(files)) {
    await writeFile(joinPath(directory, relativePath), content);
  }

  const tarballPath = await ensurePackedArtifact();
  await Bun.$`bun add ${tarballPath}`.cwd(directory).quiet();

  return directory;
}

afterEach(async () => {
  packedArtifactReady = undefined;
  await cleanupTestArtifacts();
});

describe("published package smoke tests", () => {
  test("packed tarball installs cleanly and bunx proxykit validate works in a consumer app", async () => {
    const directory = await createPackedConsumerProject({
      "package.json": JSON.stringify({
        name: "consumer-packed-validate",
        type: "module",
      }),
      "proxykit.config.ts": `import { defineConfig, defineResponseHook } from "proxykit";

export default defineConfig({
  target: "http://127.0.0.1:3000",
  logs: { enabled: false },
  hooks: [
    defineResponseHook({
      name: "packed-validate-hook",
      transform: ({ response }) => response,
    }),
  ],
});`,
    });

    const result = await Bun.$`bunx proxykit validate`.cwd(directory).quiet();
    const output = `${result.stdout.toString()}${result.stderr.toString()}`;

    expect(result.exitCode).toBe(0);
    expect(output).toContain("Validation passed.");
  });

  test("packed tarball exposes a working bunx proxykit serve flow", async () => {
    const upstreamServer = Bun.serve({
      port: 0,
      fetch(request) {
        return Response.json({
          path: new URL(request.url).pathname,
          hookValue: request.headers.get("x-packed-request"),
        });
      },
    });
    const proxyPort = await getFreePort();

    try {
      const directory = await createPackedConsumerProject({
        "package.json": JSON.stringify({
          name: "consumer-packed-serve",
          type: "module",
        }),
        "hooks/add-request-header.ts": `import { defineRequestHook, replaceRequest } from "proxykit";

export default defineRequestHook({
  name: "packed-request-hook",
  transform: ({ request }) => replaceRequest(request, {
    headers: {
      ...Object.fromEntries(request.headers.entries()),
      "x-packed-request": "published-tarball",
    },
  }),
});`,
        "proxykit.config.ts": `import { defineConfig, defineResponseHook, replaceResponse } from "proxykit";

export default defineConfig({
  target: "http://127.0.0.1:${upstreamServer.port}",
  hooksDir: "./hooks",
  server: { port: ${proxyPort} },
  logs: { enabled: false },
  hooks: [
    defineResponseHook({
      name: "packed-response-hook",
      transform: ({ response }) => replaceResponse(response, {
        headers: new Headers([...response.headers.entries(), ["x-packed-response", "true"]]),
      }),
    }),
  ],
});`,
      });

      trackChildProcess(
        Bun.spawn({
          cmd: ["bunx", "proxykit", "serve"],
          cwd: directory,
          stdout: "pipe",
          stderr: "pipe",
        }),
      );

      const response = await waitForProxy(`http://127.0.0.1:${proxyPort}/packed-smoke`);
      expect(response.status).toBe(200);
      expect(response.headers.get("x-packed-response")).toBe("true");
      expect(await response.json()).toEqual({
        path: "/packed-smoke",
        hookValue: "published-tarball",
      });
    } finally {
      await upstreamServer.stop(true);
    }
  });
});
