import { mkdtemp } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { pathToFileURL } from "node:url";

const proxykitRuntimeShim = `
const staleBodyHeaders = ["content-encoding", "content-length", "etag"];

function canMethodHaveBody(method) {
  const normalizedMethod = method.toUpperCase();
  return normalizedMethod !== "GET" && normalizedMethod !== "HEAD";
}

export function defineConfig(config) {
  return config;
}

export function defineRequestHook(hook) {
  return { ...hook, __proxykitKind: "request" };
}

export function defineResponseHook(hook) {
  if ("parse" in hook) {
    return { ...hook, __proxykitKind: "json-response" };
  }

  return { ...hook, __proxykitKind: "response" };
}

export function replaceRequest(request, init = undefined) {
  const hasBodyOverride = Boolean(
    init && Object.prototype.hasOwnProperty.call(init, "body"),
  );
  const method = init?.method ?? request.method;
  const shouldDropExistingBody = !hasBodyOverride && !canMethodHaveBody(method);
  const headers = new Headers(init?.headers ?? request.headers);

  if (hasBodyOverride || shouldDropExistingBody) {
    headers.delete("content-length");
  }

  return new Request(init?.url ?? request.url, {
    method,
    headers,
    body: hasBodyOverride
      ? init?.body ?? null
      : shouldDropExistingBody
        ? undefined
        : request.body,
    redirect: init?.redirect ?? request.redirect,
    signal: init?.signal ?? request.signal,
  });
}

export function replaceResponse(response, init = undefined) {
  const hasBodyOverride = Boolean(
    init && Object.prototype.hasOwnProperty.call(init, "body"),
  );
  const headers = new Headers(init?.headers ?? response.headers);

  if (hasBodyOverride) {
    for (const header of staleBodyHeaders) {
      headers.delete(header);
    }
  }

  return new Response(hasBodyOverride ? init?.body ?? null : response.body, {
    status: init?.status ?? response.status,
    statusText: init?.statusText ?? response.statusText,
    headers,
  });
}

export function unsafeJson() {
  return (value) => value;
}
`;

function shouldFallbackToBundledImport(error: unknown) {
  const maybeError = error as { code?: unknown; message?: unknown };
  const message =
    typeof maybeError.message === "string"
      ? maybeError.message
      : error instanceof Error
        ? error.message
        : String(error);
  const code = typeof maybeError.code === "string" ? maybeError.code : undefined;

  return (
    (code === "ERR_MODULE_NOT_FOUND" || message.includes("Cannot find package")) &&
    /Cannot find package ['\"]proxykit['\"]/.test(message)
  );
}

async function bundleAndImportModuleDefault(path: string) {
  const outputDirectory = await mkdtemp(join(tmpdir(), "proxykit-bundled-module-"));
  const buildResult = await Bun.build({
    entrypoints: [path],
    outdir: outputDirectory,
    format: "esm",
    target: "bun",
    plugins: [
      {
        name: "proxykit-runtime-shim",
        setup(build) {
          build.onResolve({ filter: /^proxykit$/ }, () => ({
            namespace: "proxykit-runtime-shim",
            path: "proxykit",
          }));
          build.onLoad({
            filter: /^proxykit$/,
            namespace: "proxykit-runtime-shim",
          }, () => ({
            contents: proxykitRuntimeShim,
            loader: "js",
          }));
        },
      },
    ],
  });

  if (!buildResult.success) {
    const messages = buildResult.logs.map((log) => log.message).join("\n");
    throw new Error(messages || `Failed to bundle external module: ${path}`);
  }

  const entrypointOutput =
    buildResult.outputs.find((output) => output.kind === "entry-point") ??
    buildResult.outputs[0];
  const bundledModulePath = entrypointOutput?.path;

  if (!bundledModulePath) {
    throw new Error(`Bundled module output was missing for: ${path}`);
  }

  return import(pathToFileURL(bundledModulePath).href);
}

export async function importExternalModule(path: string) {
  const moduleUrl = pathToFileURL(path).href;

  try {
    return await import(moduleUrl);
  } catch (error) {
    if (!shouldFallbackToBundledImport(error)) {
      throw error;
    }

    return bundleAndImportModuleDefault(path);
  }
}

export async function importExternalModuleDefault(path: string): Promise<unknown> {
  const importedModule = await importExternalModule(path);
  return importedModule.default;
}
