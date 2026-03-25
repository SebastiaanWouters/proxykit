import { isAbsolute, join, resolve } from "node:path";
import type { LoadedConfig } from "../cli/load-config";
import type { ProxykitConfig } from "../public/config";
import {
  discoverHookDirectory,
  importHookModuleDefault,
  normalizeHookModuleExport,
  type LoadedHook,
} from "../transforms/loader";
import {
  validateLoadedHooks,
  type ValidationIssue,
  type ValidationResult,
} from "../transforms/validate";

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

function hasErrors(issues: ValidationIssue[]) {
  return issues.some((issue) => issue.level === "error");
}

function createIssue(path: string, message: string): ValidationIssue {
  return {
    level: "error",
    path,
    message,
  };
}

function validatePositiveInteger(
  value: unknown,
  path: string,
  label: string,
  issues: ValidationIssue[],
  options: {
    max?: number;
  } = {},
) {
  if (!Number.isInteger(value) || (value as number) <= 0) {
    issues.push(createIssue(path, `${label} must be a positive integer.`));
    return;
  }

  if (options.max !== undefined && (value as number) > options.max) {
    issues.push(createIssue(path, `${label} must be less than or equal to ${options.max}.`));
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

function validateTarget(target: unknown, path: string) {
  if (typeof target !== "string" || target.trim().length === 0) {
    return {
      issues: [createIssue(path, "Config must define a non-empty target string.")],
      value: null,
    };
  }

  let parsedTarget: URL;

  try {
    parsedTarget = new URL(target);
  } catch {
    return {
      issues: [createIssue(path, "target must be a valid URL. Example: http://localhost:3000")],
      value: null,
    };
  }

  if (!["http:", "https:"].includes(parsedTarget.protocol)) {
    return {
      issues: [
        createIssue(
          path,
          `Unsupported target URL protocol: ${parsedTarget.protocol}. Use http:// or https://.`,
        ),
      ],
      value: null,
    };
  }

  if (parsedTarget.pathname !== "/" || parsedTarget.search || parsedTarget.hash) {
    return {
      issues: [
        createIssue(
          path,
          "target must be an origin only, without path, query, or hash. Example: http://localhost:3000",
        ),
      ],
      value: null,
    };
  }

  return {
    issues: [] satisfies ValidationIssue[],
    value: parsedTarget,
  };
}

function validateConfigShape(config: ProxykitConfig, configPath: string) {
  const issues: ValidationIssue[] = [];

  const targetValidation = validateTarget(config.target, `${configPath}#target`);
  issues.push(...targetValidation.issues);

  if (config.hooks !== undefined && !Array.isArray(config.hooks)) {
    issues.push(createIssue(`${configPath}#hooks`, "Config hooks must be an array when provided."));
  }

  if (config.hooksDir !== undefined && typeof config.hooksDir !== "string") {
    issues.push(createIssue(`${configPath}#hooksDir`, "Config hooksDir must be a string when provided."));
  }

  if (config.server?.port !== undefined) {
    validatePositiveInteger(
      config.server.port,
      `${configPath}#server.port`,
      "server.port",
      issues,
      { max: 65_535 },
    );
  }

  if (config.server?.upstreamTimeoutMs !== undefined) {
    validatePositiveInteger(
      config.server.upstreamTimeoutMs,
      `${configPath}#server.upstreamTimeoutMs`,
      "server.upstreamTimeoutMs",
      issues,
    );
  }

  if (config.server?.slowRequestMs !== undefined) {
    validatePositiveInteger(
      config.server.slowRequestMs,
      `${configPath}#server.slowRequestMs`,
      "server.slowRequestMs",
      issues,
    );
  }

  if (
    config.server?.trustForwardHeaders !== undefined &&
    config.server.trustForwardHeaders !== "auto" &&
    typeof config.server.trustForwardHeaders !== "boolean"
  ) {
    issues.push(
      createIssue(
        `${configPath}#server.trustForwardHeaders`,
        'server.trustForwardHeaders must be "auto" or a boolean.',
      ),
    );
  }

  if (config.logs?.enabled !== undefined && typeof config.logs.enabled !== "boolean") {
    issues.push(createIssue(`${configPath}#logs.enabled`, "logs.enabled must be a boolean."));
  }

  if (config.logs?.dir !== undefined && typeof config.logs.dir !== "string") {
    issues.push(createIssue(`${configPath}#logs.dir`, "logs.dir must be a string."));
  }

  if (config.logs?.retention !== undefined) {
    validatePositiveInteger(config.logs.retention, `${configPath}#logs.retention`, "logs.retention", issues);
  }

  if (config.logs?.pretty !== undefined && typeof config.logs.pretty !== "boolean") {
    issues.push(createIssue(`${configPath}#logs.pretty`, "logs.pretty must be a boolean."));
  }

  return {
    issues,
    target: targetValidation.value,
  };
}

function createExplicitHookEntries(
  configPath: string,
  hooks: NonNullable<ProxykitConfig["hooks"]>,
): LoadedHook[] {
  return hooks.map((hook, index) => ({
    path: `${configPath}#hooks[${index}]`,
    transform: hook,
  }));
}

async function loadHooksWithIssues(directory: string) {
  const discovery = await discoverHookDirectory(directory);

  if (!discovery.exists) {
    return {
      hooks: [] as LoadedHook[],
      files: [] as string[],
      issues: [] as ValidationIssue[],
    };
  }

  const issues: ValidationIssue[] = discovery.unsupportedFiles.map((relativePath) => ({
    level: "error",
    path: relativePath,
    message: "Unsupported file in hooks directory. Only hook modules and a root README.md are allowed.",
  }));
  const hooks: LoadedHook[] = [];

  for (const relativePath of discovery.supportedFiles) {
    const absolutePath = join(directory, relativePath);

    try {
      const defaultExport = await importHookModuleDefault(absolutePath);
      const loadedModuleHooks = normalizeHookModuleExport(defaultExport, relativePath);

      for (const [index, hook] of loadedModuleHooks.entries()) {
        hooks.push({
          path: loadedModuleHooks.length === 1 ? relativePath : `${relativePath}#${index}`,
          transform: hook,
        });
      }
    } catch (error) {
      issues.push({
        level: "error",
        path: relativePath,
        message: error instanceof Error ? error.message : String(error),
      });
    }
  }

  return {
    hooks,
    files: discovery.supportedFiles,
    issues,
  };
}

export async function normalizeRuntimeConfig(
  loadedConfig: LoadedConfig,
): Promise<{ config?: NormalizedRuntimeConfig; validation: ValidationResult }> {
  const shapeValidation = validateConfigShape(loadedConfig.config, loadedConfig.configPath);
  const hooksDir =
    typeof loadedConfig.config.hooksDir === "string"
      ? resolvePathFromConfig(loadedConfig.configDir, loadedConfig.config.hooksDir)
      : null;
  const directoryHooks = hooksDir
    ? await loadHooksWithIssues(hooksDir)
    : { hooks: [], files: [], issues: [] };
  const explicitHooks = Array.isArray(loadedConfig.config.hooks)
    ? createExplicitHookEntries(loadedConfig.configPath, loadedConfig.config.hooks)
    : [];
  const hooks = [...directoryHooks.hooks, ...explicitHooks];
  const hookValidation = validateLoadedHooks(
    hooks,
    directoryHooks.files.length + (explicitHooks.length > 0 ? 1 : 0),
  );
  const validationIssues = [
    ...shapeValidation.issues,
    ...directoryHooks.issues,
    ...hookValidation.issues,
  ];
  const validation: ValidationResult = {
    valid: !hasErrors(validationIssues),
    issues: validationIssues,
    hookCount: hookValidation.hookCount,
    fileCount: hookValidation.fileCount,
  };

  if (hasErrors(shapeValidation.issues) || shapeValidation.target === null) {
    return {
      validation,
    };
  }

  return {
    config: {
      source: {
        configPath: loadedConfig.configPath,
        configDir: loadedConfig.configDir,
      },
      target: shapeValidation.target,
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
