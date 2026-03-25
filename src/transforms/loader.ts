import { stat } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import type { ProxyTransform } from "./types";

const supportedModuleExtensions = [".ts", ".mts", ".js", ".mjs"] as const;
const ignoredSuffixes = [".d.ts", ".map"] as const;
const allowedRootFiles = new Set(["README.md"]);

export interface HookDirectoryDiscovery {
  directory: string;
  exists: boolean;
  supportedFiles: string[];
  unsupportedFiles: string[];
}

export interface LoadedHook {
  path: string;
  transform: ProxyTransform;
}

export interface LoadedHooks {
  hooks: LoadedHook[];
  files: string[];
}

function normalizeRelativePath(path: string) {
  return path.replaceAll("\\", "/");
}

function isHiddenPath(relativePath: string) {
  return normalizeRelativePath(relativePath).split("/").some((segment) => segment.startsWith("."));
}

function isIgnoredGeneratedFile(relativePath: string) {
  return ignoredSuffixes.some((suffix) => relativePath.endsWith(suffix));
}

function hasSupportedModuleExtension(relativePath: string) {
  return supportedModuleExtensions.some((extension) => relativePath.endsWith(extension));
}

function isAllowedRootFile(relativePath: string) {
  return !relativePath.includes("/") && allowedRootFiles.has(relativePath);
}

async function directoryExists(directory: string) {
  try {
    const info = await stat(directory);
    return info.isDirectory();
  } catch {
    return false;
  }
}

async function scanDirectoryFiles(directory: string) {
  const files: string[] = [];

  for await (const relativePath of new Bun.Glob("**/*").scan({
    cwd: directory,
    absolute: false,
    onlyFiles: true,
  })) {
    files.push(normalizeRelativePath(relativePath));
  }

  files.sort((left, right) => left.localeCompare(right));
  return files;
}

export async function discoverHookDirectory(directory: string): Promise<HookDirectoryDiscovery> {
  const exists = await directoryExists(directory);

  if (!exists) {
    return {
      directory,
      exists: false,
      supportedFiles: [],
      unsupportedFiles: [],
    };
  }

  const allFiles = await scanDirectoryFiles(directory);
  const supportedFiles: string[] = [];
  const unsupportedFiles: string[] = [];

  for (const relativePath of allFiles) {
    if (isHiddenPath(relativePath) || isIgnoredGeneratedFile(relativePath)) {
      continue;
    }

    if (isAllowedRootFile(relativePath)) {
      continue;
    }

    if (hasSupportedModuleExtension(relativePath)) {
      supportedFiles.push(relativePath);
      continue;
    }

    unsupportedFiles.push(relativePath);
  }

  return {
    directory,
    exists: true,
    supportedFiles,
    unsupportedFiles,
  };
}

export async function importHookModuleDefault(path: string): Promise<unknown> {
  const moduleUrl = pathToFileURL(path).href;
  const importedModule = await import(moduleUrl);
  return importedModule.default;
}

export function normalizeHookModuleExport(value: unknown, source: string) {
  if (value === undefined) {
    throw new Error(
      `Invalid hook module: ${source}\nExpected a default export containing a transform or array of transforms.`,
    );
  }

  if (Array.isArray(value)) {
    if (value.length === 0) {
      throw new Error(
        `Invalid hook module: ${source}\nExpected a non-empty default export array of transforms.`,
      );
    }

    return value as ProxyTransform[];
  }

  return [value as ProxyTransform];
}

export async function loadHookModule(path: string) {
  return normalizeHookModuleExport(await importHookModuleDefault(path), path);
}

export async function loadHooks(directory: string): Promise<LoadedHooks> {
  const discovery = await discoverHookDirectory(directory);

  if (!discovery.exists) {
    return {
      hooks: [],
      files: [],
    };
  }

  if (discovery.unsupportedFiles.length > 0) {
    throw new Error(
      [
        `Invalid hooks directory: ${directory}`,
        ...discovery.unsupportedFiles.map((path) => `Unsupported file: ${path}`),
      ].join("\n"),
    );
  }

  const hooks: LoadedHook[] = [];

  for (const relativePath of discovery.supportedFiles) {
    const absolutePath = join(directory, relativePath);
    const transforms = await loadHookModule(absolutePath);

    for (const transform of transforms) {
      hooks.push({
        path: relativePath,
        transform,
      });
    }
  }

  return {
    hooks,
    files: discovery.supportedFiles,
  };
}
