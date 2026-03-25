import { isAbsolute, resolve } from "node:path";
import type { LoadedHook } from "../transforms/loader";
import { loadHooks } from "../transforms/loader";
import { validateLoadedHooks, type ValidationResult } from "../transforms/validate";
import type { ProxykitConfig } from "../public/config";
import type { LoadedConfig } from "../cli/load-config";

export type ForwardedHeaderTrustMode = "always" | "never" | "auto";

export interface NormalizedRuntimeConfig {
  source: {
    configPath: string;
    configDir: string;
  };
  target: URL;
  server: {
    port: number;
    upstreamTimeoutMs: number;
    slowRequestMs: number;
    trustForwardHeaders: ForwardedHeaderTrustMode;
  };
  logs: {
    enabled: boolean;
    dir: string;
    retention: number;
    pretty: boolean;
  };
  hooksDir: string | null;
  hooks: LoadedHook[];
}

function assertPositiveInteger(value: unknown, label: string) {
  if (!Number.isInteger(value) || (value as number) <= 0) {
    throw new Error(`${label} must be a positive integer.`);
  }
}

function parseForwardedHeaderTrustMode(value: "auto" | boolean | undefined) {
  if (value === undefined || value === "auto") {
    return "auto" as const;
  }

  return value ? "always" as const : "never" as const;
}

function resolvePathFromConfig(configDir: string, path: string) {
  return isAbsolute(path) ? path : resolve(configDir, path);
}

function normalizeTarget(target: string) {
  const parsedTarget = new URL(target);

  if (!["http:", "https:"].includes(parsedTarget.protocol)) {
    throw new Error(
      `Unsupported target URL protocol: ${parsedTarget.protocol}. Use http:// or https://.`,
    );
  }

  if (parsedTarget.pathname !== "/" || parsedTarget.search || parsedTarget.hash) {
    throw new Error(
      "target must be an origin only, without path, query, or hash. Example: http://localhost:3000",
    );
  }

  return parsedTarget;
}

function normalizeConfigShape(config: ProxykitConfig) {
  if (typeof config.target !== "string" || config.target.trim().length === 0) {
    throw new Error("Config must define a non-empty target string.");
  }

  if (config.hooks !== undefined && !Array.isArray(config.hooks)) {
    throw new Error("Config hooks must be an array when provided.");
  }

  if (config.hooksDir !== undefined && typeof config.hooksDir !== "string") {
    throw new Error("Config hooksDir must be a string when provided.");
  }

  if (config.server?.port !== undefined) {
    assertPositiveInteger(config.server.port, "server.port");
  }

  if (config.server?.upstreamTimeoutMs !== undefined) {
    assertPositiveInteger(config.server.upstreamTimeoutMs, "server.upstreamTimeoutMs");
  }

  if (config.server?.slowRequestMs !== undefined) {
    assertPositiveInteger(config.server.slowRequestMs, "server.slowRequestMs");
  }

  if (
    config.server?.trustForwardHeaders !== undefined &&
    config.server.trustForwardHeaders !== "auto" &&
    typeof config.server.trustForwardHeaders !== "boolean"
  ) {
    throw new Error('server.trustForwardHeaders must be "auto" or a boolean.');
  }

  if (config.logs?.enabled !== undefined && typeof config.logs.enabled !== "boolean") {
    throw new Error("logs.enabled must be a boolean.");
  }

  if (config.logs?.dir !== undefined && typeof config.logs.dir !== "string") {
    throw new Error("logs.dir must be a string.");
  }

  if (config.logs?.retention !== undefined) {
    assertPositiveInteger(config.logs.retention, "logs.retention");
  }

  if (config.logs?.pretty !== undefined && typeof config.logs.pretty !== "boolean") {
    throw new Error("logs.pretty must be a boolean.");
  }
}

function createExplicitHookEntries(configPath: string, hooks: NonNullable<ProxykitConfig["hooks"]>): LoadedHook[] {
  return hooks.map((hook, index) => ({
    path: `${configPath}#hooks[${index}]`,
    transform: hook,
  }));
}

export async function normalizeRuntimeConfig(
  loadedConfig: LoadedConfig,
): Promise<{ config: NormalizedRuntimeConfig; validation: ValidationResult }> {
  normalizeConfigShape(loadedConfig.config);

  const hooksDir = loadedConfig.config.hooksDir
    ? resolvePathFromConfig(loadedConfig.configDir, loadedConfig.config.hooksDir)
    : null;
  const directoryHooks = hooksDir ? await loadHooks(hooksDir) : { hooks: [], files: [] };
  const explicitHooks = loadedConfig.config.hooks
    ? createExplicitHookEntries(loadedConfig.configPath, loadedConfig.config.hooks)
    : [];
  const hooks = [...directoryHooks.hooks, ...explicitHooks];
  const validation = validateLoadedHooks(
    hooks,
    directoryHooks.files.length + (explicitHooks.length > 0 ? 1 : 0),
  );

  return {
    config: {
      source: {
        configPath: loadedConfig.configPath,
        configDir: loadedConfig.configDir,
      },
      target: normalizeTarget(loadedConfig.config.target),
      server: {
        port: loadedConfig.config.server?.port ?? 9642,
        upstreamTimeoutMs: loadedConfig.config.server?.upstreamTimeoutMs ?? 30_000,
        slowRequestMs: loadedConfig.config.server?.slowRequestMs ?? 1_000,
        trustForwardHeaders: parseForwardedHeaderTrustMode(
          loadedConfig.config.server?.trustForwardHeaders,
        ),
      },
      logs: {
        enabled: loadedConfig.config.logs?.enabled ?? true,
        dir: resolvePathFromConfig(
          loadedConfig.configDir,
          loadedConfig.config.logs?.dir ?? ".evlog/logs",
        ),
        retention: loadedConfig.config.logs?.retention ?? 31,
        pretty: loadedConfig.config.logs?.pretty ?? false,
      },
      hooksDir,
      hooks,
    },
    validation,
  };
}
