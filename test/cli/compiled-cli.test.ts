import { afterEach, describe, expect, test } from "bun:test";
import { createServer } from "node:net";
import { join } from "node:path";

const repoRoot = process.cwd();
const tempDirectories: string[] = [];
const childProcesses: Array<{ kill(signal?: number): void; exited: Promise<number> }> = [];
let compiledReady: Promise<void> | undefined;

async function ensureCompiledArtifacts() {
  compiledReady ??= (async () => {
    await Bun.$`bun run build`;
    await Bun.$`bun run build:cli:compile`;
  })();

  await compiledReady;
}

async function createTempDir() {
  const directory = (await Bun.$`mktemp -d`.text()).trim();
  tempDirectories.push(directory);
  return directory;
}

async function writeFile(path: string, content: string) {
  await Bun.$`mkdir -p ${path.slice(0, path.lastIndexOf("/"))}`;
  await Bun.write(path, content);
}

async function getFreePort() {
  return await new Promise<number>((resolve, reject) => {
    const server = createServer();

    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (!address || typeof address === "string") {
        server.close();
        reject(new Error("Failed to resolve a free port."));
        return;
      }

      const { port } = address;
      server.close((error) => {
        if (error) {
          reject(error);
          return;
        }

        resolve(port);
      });
    });
  });
}

async function createConsumerProject(
  files: Record<string, string>,
  options: { linkProxykit?: boolean } = {},
) {
  const directory = await createTempDir();

  for (const [relativePath, content] of Object.entries(files)) {
    await writeFile(join(directory, relativePath), content);
  }

  if (options.linkProxykit ?? true) {
    await Bun.$`mkdir -p ${join(directory, "node_modules")}`;
    await Bun.$`ln -s ${repoRoot} ${join(directory, "node_modules/proxykit")}`;
  }

  return directory;
}

async function waitForProxy(url: string, timeoutMs = 10_000) {
  const startedAt = Date.now();

  while (Date.now() - startedAt < timeoutMs) {
    try {
      const response = await fetch(url);
      return response;
    } catch {
      await Bun.sleep(100);
    }
  }

  throw new Error(`Timed out waiting for proxy at ${url}`);
}

afterEach(async () => {
  while (childProcesses.length > 0) {
    const child = childProcesses.pop();
    if (child) {
      child.kill();
      await child.exited;
    }
  }

  while (tempDirectories.length > 0) {
    const directory = tempDirectories.pop();
    if (directory) {
      await Bun.$`rm -rf ${directory}`;
    }
  }
});

describe("compiled cli smoke tests", () => {
  test("compiled cli validates consumer config without proxykit installed", async () => {
    await ensureCompiledArtifacts();

    const directory = await createConsumerProject(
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

    const result = await Bun.$`${join(repoRoot, "dist/compiled/proxykit")} validate`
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
      const directory = await createConsumerProject({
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

      const child = Bun.spawn({
        cmd: [join(repoRoot, "dist/compiled/proxykit"), "serve"],
        cwd: directory,
        stdout: "pipe",
        stderr: "pipe",
      });
      childProcesses.push(child);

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
});
