import { join } from "node:path";
import {
  discoverHookDirectory,
  importHookModuleDefault,
  normalizeHookModuleExport,
} from "./loader";
import type { LoadedHook } from "./loader";
import type { HookKind, ProxyHook, ProxyTransform } from "./types";

export interface ValidationIssue {
  level: "error" | "warning";
  path: string;
  message: string;
}

export interface ValidationResult {
  valid: boolean;
  issues: ValidationIssue[];
  hookCount: number;
  fileCount: number;
}

function isObjectLike(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isFunction(value: unknown): value is (...args: never[]) => unknown {
  return typeof value === "function";
}

function isJsonResponseHookShape(hook: Record<string, unknown>) {
  return "parse" in hook;
}

function isHookKind(value: unknown): value is HookKind {
  return value === "request" || value === "response" || value === "json-response";
}

export function validateHookShape(hook: unknown, source: string): ValidationIssue[] {
  const issues: ValidationIssue[] = [];

  if (!isObjectLike(hook)) {
    return [{
      level: "error",
      path: source,
      message: "Hook must be an object.",
    }];
  }

  if (typeof hook.name !== "string" || hook.name.trim().length === 0) {
    issues.push({
      level: "error",
      path: source,
      message: "Hook must define a non-empty string name.",
    });
  }

  if (!isFunction(hook.transform)) {
    issues.push({
      level: "error",
      path: source,
      message: "Hook must define a transform(context) function.",
    });
  }

  if (hook.match !== undefined && !isFunction(hook.match)) {
    issues.push({
      level: "error",
      path: source,
      message: "Optional match property must be a function.",
    });
  }

  if (hook.requestMatch !== undefined && !isFunction(hook.requestMatch)) {
    issues.push({
      level: "error",
      path: source,
      message: "Optional requestMatch property must be a function.",
    });
  }

  if (hook.parse !== undefined && !isFunction(hook.parse)) {
    issues.push({
      level: "error",
      path: source,
      message: "Optional parse property must be a function.",
    });
  }

  if (hook.kind !== undefined && !isHookKind(hook.kind)) {
    issues.push({
      level: "error",
      path: source,
      message: 'Optional kind property must be "request", "response", or "json-response".',
    });
  }

  if (hook.kind === "request" && hook.parse !== undefined) {
    issues.push({
      level: "error",
      path: source,
      message: 'Request hooks may not define parse(...). Use kind: "json-response" or defineResponseHook(...) for JSON response hooks.',
    });
  }

  if (hook.kind === "response" && hook.parse !== undefined) {
    issues.push({
      level: "error",
      path: source,
      message: 'Response hooks may not define parse(...). Use kind: "json-response" or defineResponseHook(...) for JSON response hooks.',
    });
  }

  if (hook.kind === "json-response" && hook.parse === undefined) {
    issues.push({
      level: "error",
      path: source,
      message: 'JSON response hooks must define parse(...).',
    });
  }

  if (
    isJsonResponseHookShape(hook) &&
    hook.parse !== undefined &&
    hook.requestMatch === undefined
  ) {
    issues.push({
      level: "warning",
      path: source,
      message: "JSON response hooks should define requestMatch(...) to avoid conservative match-all prefetch behavior.",
    });
  }

  return issues;
}

export function validateLoadedHooks(
  hooks: LoadedHook[],
  fileCount = new Set(hooks.map((hook) => hook.path)).size,
): ValidationResult {
  const issues: ValidationIssue[] = [];
  const seenNames = new Map<string, string>();
  let hookCount = 0;

  for (const [index, hook] of hooks.entries()) {
    const source = hook.path || `hook#${index}`;
    const shapeIssues = validateHookShape(hook.transform, source);
    issues.push(...shapeIssues);

    if (
      !isObjectLike(hook.transform) ||
      typeof hook.transform.name !== "string" ||
      hook.transform.name.trim().length === 0
    ) {
      continue;
    }

    const existing = seenNames.get(hook.transform.name);
    if (existing) {
      issues.push({
        level: "error",
        path: source,
        message: `Duplicate hook name "${hook.transform.name}". Already defined in ${existing}.`,
      });
      continue;
    }

    seenNames.set(hook.transform.name, source);
    hookCount += 1;
  }

  return {
    valid: issues.every((issue) => issue.level !== "error"),
    issues,
    hookCount,
    fileCount,
  };
}

export async function validateHookDirectory(directory: string): Promise<ValidationResult> {
  const discovery = await discoverHookDirectory(directory);

  if (!discovery.exists) {
    return {
      valid: true,
      issues: [],
      hookCount: 0,
      fileCount: 0,
    };
  }

  const issues: ValidationIssue[] = [];
  const loadedHooks: LoadedHook[] = [];

  for (const relativePath of discovery.unsupportedFiles) {
    issues.push({
      level: "error",
      path: relativePath,
      message: "Unsupported file in hooks directory. Only hook modules and a root README.md are allowed.",
    });
  }

  for (const relativePath of discovery.supportedFiles) {
    const absolutePath = join(directory, relativePath);

    try {
      const defaultExport = await importHookModuleDefault(absolutePath);
      const hooks = normalizeHookModuleExport(defaultExport, relativePath);

      for (const [index, hook] of hooks.entries()) {
        loadedHooks.push({
          path: hooks.length === 1 ? relativePath : `${relativePath}#${index}`,
          transform: hook,
        });
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      issues.push({
        level: "error",
        path: relativePath,
        message,
      });
    }
  }

  const hookValidation = validateLoadedHooks(loadedHooks, discovery.supportedFiles.length);

  return {
    valid: [...issues, ...hookValidation.issues].every((issue) => issue.level !== "error"),
    issues: [...issues, ...hookValidation.issues],
    hookCount: hookValidation.hookCount,
    fileCount: discovery.supportedFiles.length,
  };
}

export function validateTransformShape(transform: unknown, source: string) {
  return validateHookShape(transform, source);
}

export function isProxyHook(value: unknown): value is ProxyHook {
  return validateHookShape(value, "hook").every((issue) => issue.level !== "error");
}

export function isProxyTransform(value: unknown): value is ProxyTransform {
  return isProxyHook(value);
}
