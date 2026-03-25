import { afterEach, describe, expect, test } from "bun:test";
import {
  defineRequestHook,
  defineResponseHook,
  replaceRequest,
  replaceResponse,
} from "../../src/public/index";
import type { ValidationResult } from "../../src/transforms/validate";
import type { NormalizedRuntimeConfig } from "../../src/runtime/config";
import { resetRuntimeLoggingForTests } from "../../src/runtime/logging";
import { startProxyServer } from "../../src/runtime/server";

const servers: Array<Bun.Server<unknown>> = [];
const tempDirectories: string[] = [];
const emptyValidation: ValidationResult = {
  valid: true,
  issues: [],
  hookCount: 0,
  fileCount: 0,
};

async function createTempDir() {
  const directory = (await Bun.$`mktemp -d`.text()).trim();
  tempDirectories.push(directory);
  return directory;
}

async function listFiles(directory: string) {
  const files: string[] = [];

  for await (const path of new Bun.Glob("**/*").scan({
    cwd: directory,
    onlyFiles: true,
  })) {
    files.push(path);
  }

  files.sort((left, right) => left.localeCompare(right));
  return files;
}

async function waitFor(predicate: () => Promise<boolean>, timeoutMs = 500) {
  const startedAt = Date.now();

  while (Date.now() - startedAt < timeoutMs) {
    if (await predicate()) {
      return true;
    }

    await Bun.sleep(25);
  }

  return predicate();
}

function createRuntimeConfig(overrides: Partial<NormalizedRuntimeConfig>): NormalizedRuntimeConfig {
  return {
    source: {
      configPath: "/tmp/proxykit.config.ts",
      configDir: "/tmp",
    },
    target: new URL("http://127.0.0.1:3000"),
    server: {
      port: 0,
      upstreamTimeoutMs: 100,
      slowRequestMs: 1_000,
      trustForwardHeaders: "auto",
    },
    logs: {
      enabled: false,
      dir: "/tmp/proxykit-logs",
      retention: 31,
      pretty: false,
    },
    hooksDir: null,
    hooks: [],
    ...overrides,
  };
}

function trackServer(server: Bun.Server<unknown>) {
  servers.push(server);
  return server;
}

afterEach(async () => {
  while (servers.length > 0) {
    void servers.pop()?.stop(true);
  }

  while (tempDirectories.length > 0) {
    const directory = tempDirectories.pop();
    if (directory) {
      await Bun.$`rm -rf ${directory}`;
    }
  }

  resetRuntimeLoggingForTests();
});

describe("proxy runtime server", () => {
  test("proxies requests end-to-end through request and response hooks", async () => {
    const upstream = trackServer(Bun.serve({
      port: 0,
      fetch(request) {
        const url = new URL(request.url);

        return Response.json({
          pathname: url.pathname,
          search: url.search,
          addedHeader: request.headers.get("x-added-by-hook"),
          requestId: request.headers.get("x-request-id"),
        });
      },
    }));

    const proxy = trackServer(startProxyServer(
      createRuntimeConfig({
        target: new URL(`http://127.0.0.1:${upstream.port}`),
        hooks: [
          {
            path: "request-hook.ts",
            transform: defineRequestHook({
              name: "rewrite-request",
              match: ({ request }) => new URL(request.url).pathname === "/before",
              transform: ({ request }) => {
                const nextUrl = new URL(request.url);
                nextUrl.pathname = "/after";
                nextUrl.searchParams.set("from", "hook");

                const headers = new Headers(request.headers);
                headers.set("x-added-by-hook", "true");

                return replaceRequest(request, {
                  url: nextUrl,
                  headers,
                });
              },
            }),
          },
          {
            path: "response-hook.ts",
            transform: defineResponseHook({
              name: "add-response-header",
              transform: ({ response }) => {
                const headers = new Headers(response.headers);
                headers.set("x-response-hook", "applied");
                return replaceResponse(response, { headers });
              },
            }),
          },
        ],
      }),
      {
        ...emptyValidation,
        hookCount: 2,
        fileCount: 2,
      },
    ));

    const response = await fetch(`http://127.0.0.1:${proxy.port}/before?keep=yes`);
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(response.headers.get("x-response-hook")).toBe("applied");
    expect(response.headers.get("x-request-id")).toBeString();
    expect(body).toEqual({
      pathname: "/after",
      search: "?keep=yes&from=hook",
      addedHeader: "true",
      requestId: response.headers.get("x-request-id"),
    });
  });

  test("returns 504 when the upstream exceeds the configured timeout", async () => {
    const upstream = trackServer(Bun.serve({
      port: 0,
      async fetch() {
        await Bun.sleep(25);
        return new Response("late", { status: 200 });
      },
    }));

    const proxy = trackServer(startProxyServer(
      createRuntimeConfig({
        target: new URL(`http://127.0.0.1:${upstream.port}`),
        server: {
          port: 0,
          upstreamTimeoutMs: 5,
          slowRequestMs: 1,
          trustForwardHeaders: "auto",
        },
      }),
      emptyValidation,
    ));

    const response = await fetch(`http://127.0.0.1:${proxy.port}/timeout`);

    expect(response.status).toBe(504);
    expect(await response.text()).toBe("Gateway Timeout");
    expect(response.headers.get("x-request-id")).toBeString();
  });

  test("creates filesystem logs when logging is enabled", async () => {
    const logsDir = `${await createTempDir()}/logs`;
    const upstream = trackServer(Bun.serve({
      port: 0,
      async fetch() {
        await Bun.sleep(10);
        return new Response("ok", { status: 200 });
      },
    }));

    const proxy = trackServer(startProxyServer(
      createRuntimeConfig({
        target: new URL(`http://127.0.0.1:${upstream.port}`),
        server: {
          port: 0,
          upstreamTimeoutMs: 100,
          slowRequestMs: 1,
          trustForwardHeaders: "auto",
        },
        logs: {
          enabled: true,
          dir: logsDir,
          retention: 5,
          pretty: false,
        },
      }),
      emptyValidation,
    ));

    const response = await fetch(`http://127.0.0.1:${proxy.port}/slow`);
    expect(response.status).toBe(200);

    expect(
      await waitFor(async () => (await listFiles(logsDir)).length > 0),
    ).toBe(true);
  });

  test("does not create filesystem logs when logging is disabled", async () => {
    const logsDir = `${await createTempDir()}/logs`;
    const upstream = trackServer(Bun.serve({
      port: 0,
      async fetch() {
        await Bun.sleep(10);
        return new Response("ok", { status: 200 });
      },
    }));

    const proxy = trackServer(startProxyServer(
      createRuntimeConfig({
        target: new URL(`http://127.0.0.1:${upstream.port}`),
        server: {
          port: 0,
          upstreamTimeoutMs: 100,
          slowRequestMs: 1,
          trustForwardHeaders: "auto",
        },
        logs: {
          enabled: false,
          dir: logsDir,
          retention: 5,
          pretty: false,
        },
      }),
      emptyValidation,
    ));

    const response = await fetch(`http://127.0.0.1:${proxy.port}/slow`);
    expect(response.status).toBe(200);

    expect(
      await waitFor(async () => await Bun.file(logsDir).exists(), 150),
    ).toBe(false);
  });
});
