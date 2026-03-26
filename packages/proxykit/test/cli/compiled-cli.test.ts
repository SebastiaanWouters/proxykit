import { afterEach, describe, expect, test } from "bun:test";
import {
  cleanupTestArtifacts,
  createConsumerProject,
  getFreePort,
  joinPath,
  resolveFromImportMeta,
  trackChildProcess,
  waitForProxy,
} from "./test-utils";

const packageRoot = resolveFromImportMeta(import.meta.url, "../../");
const workspaceRoot = resolveFromImportMeta(import.meta.url, "../../../../");
let compiledReady: Promise<void> | undefined;

async function ensureCompiledArtifacts() {
  compiledReady ??= (async () => {
    await Bun.$`bun run build`.cwd(packageRoot);
    await Bun.$`bun run build:binary`.cwd(packageRoot);
  })();

  await compiledReady;
}

afterEach(async () => {
  await cleanupTestArtifacts();
});

describe("compiled cli smoke tests", () => {
  test("compiled cli validates consumer config without proxykit installed", async () => {
    await ensureCompiledArtifacts();

    const directory = await createConsumerProject(
      packageRoot,
      {
        "package.json": JSON.stringify({
          name: "consumer-compiled-validate",
          type: "module",
        }),
        "hooks/add-request-header.ts": `import { defineRequestHook } from "proxykit";

export default defineRequestHook({
  name: "add-request-header",
  transform: ({ request }) => request,
});`,
        "proxykit.config.ts": `import { defineConfig } from "proxykit";

export default defineConfig({
  target: "http://127.0.0.1:3000",
  hooksDir: "./hooks",
  logs: { enabled: false },
});`,
      },
      { linkProxykit: false },
    );

    const result = await Bun.$`${joinPath(packageRoot, "dist/compiled/proxykit")} validate`
      .cwd(directory)
      .quiet();
    const output = `${result.stdout.toString()}${result.stderr.toString()}`;

    expect(result.exitCode).toBe(0);
    expect(output).toContain("Validation passed.");
  });

  test("compiled cli serves a consumer project with local hook dependencies", async () => {
    await ensureCompiledArtifacts();

    const upstreamServer = Bun.serve({
      port: 0,
      fetch(request) {
        return Response.json({
          path: new URL(request.url).pathname,
          hookValue: request.headers.get("x-hook-value"),
        });
      },
    });
    const proxyPort = await getFreePort();

    try {
      const directory = await createConsumerProject(packageRoot, {
        "package.json": JSON.stringify({
          name: "consumer-compiled-serve",
          type: "module",
        }),
        "lib/hook-value.ts": `export function getHookValue() {
  return "nested-local-dependency";
}`,
        "hooks/add-request-header.ts": `import { defineRequestHook, replaceRequest } from "proxykit";
import { getHookValue } from "../lib/hook-value";

export default defineRequestHook({
  name: "add-request-header",
  transform: ({ request }) => replaceRequest(request, {
    headers: {
      ...Object.fromEntries(request.headers.entries()),
      "x-hook-value": getHookValue(),
    },
  }),
});`,
        "proxykit.config.ts": `import { defineConfig } from "proxykit";

export default defineConfig({
  target: "http://127.0.0.1:${upstreamServer.port}",
  hooksDir: "./hooks",
  server: { port: ${proxyPort} },
  logs: { enabled: false },
});`,
      });

      const compiledCliPath = joinPath(packageRoot, "dist/compiled/proxykit");

      trackChildProcess(
        Bun.spawn({
          cmd: [compiledCliPath, "serve"],
          cwd: directory,
          stdout: "pipe",
          stderr: "pipe",
        }),
      );

      const response = await waitForProxy(`http://127.0.0.1:${proxyPort}/compiled-smoke`);
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({
        path: "/compiled-smoke",
        hookValue: "nested-local-dependency",
      });
    } finally {
      await upstreamServer.stop(true);
    }
  }, 20_000);

  test("compiled cli serves the workspace compile-config fixture app", async () => {
    await ensureCompiledArtifacts();

    const upstreamServer = Bun.serve({
      port: 0,
      fetch(request) {
        return Response.json({
          path: new URL(request.url).pathname,
          hookValue: request.headers.get("x-hook-value"),
        });
      },
    });
    const proxyPort = await getFreePort();
    const compiledCliPath = joinPath(packageRoot, "dist/compiled/proxykit");
    const fixtureConfigPath = joinPath(workspaceRoot, "apps/compile-config/proxykit.config.ts");

    try {
      trackChildProcess(
        Bun.spawn({
          cmd: [compiledCliPath, "serve", "--config", fixtureConfigPath],
          cwd: workspaceRoot,
          env: {
            ...process.env,
            PROXYKIT_FIXTURE_TARGET: `http://127.0.0.1:${upstreamServer.port}`,
            PROXYKIT_FIXTURE_PORT: String(proxyPort),
          },
          stdout: "pipe",
          stderr: "pipe",
        }),
      );

      const response = await waitForProxy(`http://127.0.0.1:${proxyPort}/fixture-smoke`);
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({
        path: "/fixture-smoke",
        hookValue: "workspace-consumer",
      });
    } finally {
      await upstreamServer.stop(true);
    }
  }, 20_000);
});
