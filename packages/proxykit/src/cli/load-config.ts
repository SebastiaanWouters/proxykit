import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import type { ProxykitConfig } from "../public/config";
import { importExternalModule } from "../runtime/module-loader";

export const supportedConfigNames = [
  "proxykit.config.ts",
  "proxykit.config.js",
  "proxykit.config.mjs",
] as const;

export interface LoadedConfig {
  config: ProxykitConfig;
  configPath: string;
  configDir: string;
}

function isObjectLike(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

async function pathExists(path: string) {
  return Bun.file(path).exists();
}

export async function resolveConfigPath(options: {
  cwd?: string;
  configPath?: string;
} = {}) {
  const cwd = options.cwd ?? process.cwd();

  if (options.configPath) {
    const resolvedPath = isAbsolute(options.configPath)
      ? options.configPath
      : resolve(cwd, options.configPath);

    if (!(await pathExists(resolvedPath))) {
      throw new Error(`Config file not found: ${resolvedPath}`);
    }

    return resolvedPath;
  }

  for (const name of supportedConfigNames) {
    const candidate = join(cwd, name);
    if (await pathExists(candidate)) {
      return candidate;
    }
  }

  throw new Error(
    `Could not find a proxykit config in ${cwd}. Tried: ${supportedConfigNames.join(", ")}`,
  );
}

export async function loadConfig(options: {
  cwd?: string;
  configPath?: string;
} = {}): Promise<LoadedConfig> {
  const configPath = await resolveConfigPath(options);
  const importedModule = await importExternalModule(configPath);

  if (!("default" in importedModule)) {
    throw new Error(`Config file must have a default export: ${configPath}`);
  }

  const config = importedModule.default;

  if (!isObjectLike(config)) {
    throw new Error(`Config default export must be an object: ${configPath}`);
  }

  return {
    config: config as unknown as ProxykitConfig,
    configPath,
    configDir: dirname(configPath),
  };
}

export function describeLoadedConfig(loadedConfig: LoadedConfig) {
  return basename(loadedConfig.configPath);
}
