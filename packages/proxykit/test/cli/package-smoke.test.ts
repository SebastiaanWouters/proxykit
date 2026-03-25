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
let buildReady: Promise<void> | undefined;

async function ensureBuild() {
  buildReady ??= (async () => {
    await Bun.$`bun run build`.cwd(packageRoot);
  })();

  await buildReady;
}

afterEach(async () => {
  await cleanupTestArtifacts();
});

describe("built package smoke tests", () => {
  test("built cli validates a consumer project that imports proxykit", async () => {
    await ensureBuild();

    const directory = await createConsumerProject(packageRoot, {
      "package.json": JSON.stringify({
        name: "consumer-validate",
        type: "module",
      }),
      "proxykit.config.ts": `import { defineConfig, defineResponseHook } from "proxykit";

export default defineConfig({
  target: "http://127.0.0.1:3000",
  logs: { enabled: false },
  hooks: [
    defineResponseHook({
      name: "add-header",
      transform: ({ response }) => new Response(response.body, {
        status: response.status,
        headers: new Headers([...response.headers.entries(), ["x-validated", "yes"]]),
      }),
    }),
  ],
});`,
    });

    const result = await Bun.$`bun ${joinPath(packageRoot, "dist/bin/proxykit.mjs")} validate`
      .cwd(directory)
      .quiet();
    const output = `${result.stdout.toString()}${result.stderr.toString()}`;

    expect(result.exitCode).toBe(0);
    expect(output).toContain("Validation passed.");
  });

  test("built cli serves a consumer project end-to-end", async () => {
    await ensureBuild();

    const upstreamServer = Bun.serve({
      port: 0,
      fetch(request) {
        return Response.json({
          path: new URL(request.url).pathname,
          consumerHeader: request.headers.get("x-consumer-request"),
        });
      },
    });
    const proxyPort = await getFreePort();

    try {
      const directory = await createConsumerProject(packageRoot, {
        "package.json": JSON.stringify({
          name: "consumer-serve",
          type: "module",
        }),
        "hooks/add-request-header.ts": `import { defineRequestHook, replaceRequest } from "proxykit";

export default defineRequestHook({
  name: "add-request-header",
  transform: ({ request }) => replaceRequest(request, {
    headers: {
      ...Object.fromEntries(request.headers.entries()),
      "x-consumer-request": "hooked",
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
      name: "add-response-header",
      transform: ({ response }) => replaceResponse(response, {
        headers: new Headers([...response.headers.entries(), ["x-consumer-response", "true"]]),
      }),
    }),
  ],
});`,
      });

      const cliPath = joinPath(packageRoot, "dist/bin/proxykit.mjs");

      trackChildProcess(
        Bun.spawn({
          cmd: ["bun", cliPath, "serve"],
          cwd: directory,
          stdout: "pipe",
          stderr: "pipe",
        }),
      );

      const response = await waitForProxy(`http://127.0.0.1:${proxyPort}/api/items`);
      expect(response.status).toBe(200);
      expect(response.headers.get("x-consumer-response")).toBe("true");
      expect(await response.json()).toEqual({
        path: "/api/items",
        consumerHeader: "hooked",
      });
    } finally {
      await upstreamServer.stop(true);
    }
  });
});
