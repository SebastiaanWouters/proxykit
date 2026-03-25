import { afterEach, describe, expect, test } from "bun:test";
import { createServer } from "node:net";
import { join } from "node:path";

const repoRoot = process.cwd();
const tempDirectories: string[] = [];
const childProcesses: Array<{ kill(signal?: number): void; exited: Promise<number> }> = [];
let buildReady: Promise<void> | undefined;

async function ensureBuild() {
  buildReady ??= (async () => {
    await Bun.$`bun run build`;
  })();

  await buildReady;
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

async function createConsumerProject(files: Record<string, string>) {
  const directory = await createTempDir();

  for (const [relativePath, content] of Object.entries(files)) {
    await writeFile(join(directory, relativePath), content);
  }

  await Bun.$`mkdir -p ${join(directory, "node_modules")}`;
  await Bun.$`ln -s ${repoRoot} ${join(directory, "node_modules/proxykit")}`;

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

describe("built package smoke tests", () => {
  test("built cli validates a consumer project that imports proxykit", async () => {
    await ensureBuild();

    const directory = await createConsumerProject({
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

    const result = await Bun.$`bun ${join(repoRoot, "dist/bin/proxykit.mjs")} validate`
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
      const directory = await createConsumerProject({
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

      const child = Bun.spawn({
        cmd: ["bun", join(repoRoot, "dist/bin/proxykit.mjs"), "serve"],
        cwd: directory,
        stdout: "pipe",
        stderr: "pipe",
      });
      childProcesses.push(child);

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
