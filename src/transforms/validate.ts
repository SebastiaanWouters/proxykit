import { join } from "node:path";
import {
  discoverHookDirectory,
  importHookModuleDefault,
  normalizeHookModuleExport,
} from "./loader";
import type { ProxyTransform } from "./types";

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

function isJsonResponseTransformShape(transform: Record<string, unknown>) {
  return "parse" in transform;
}

export function validateTransformShape(transform: unknown, source: string): ValidationIssue[] {
  const issues: ValidationIssue[] = [];

  if (!isObjectLike(transform)) {
    return [{
      level: "error",
      path: source,
      message: "Transform must be an object.",
    }];
  }

  if (typeof transform.name !== "string" || transform.name.trim().length === 0) {
    issues.push({
      level: "error",
      path: source,
      message: "Transform must define a non-empty string name.",
    });
  }

  if (!isFunction(transform.transform)) {
    issues.push({
      level: "error",
      path: source,
      message: "Transform must define a transform(context) function.",
    });
  }

  if (transform.match !== undefined && !isFunction(transform.match)) {
    issues.push({
      level: "error",
      path: source,
      message: "Optional match property must be a function.",
    });
  }

  if (transform.requestMatch !== undefined && !isFunction(transform.requestMatch)) {
    issues.push({
      level: "error",
      path: source,
      message: "Optional requestMatch property must be a function.",
    });
  }

  if (transform.parse !== undefined && !isFunction(transform.parse)) {
    issues.push({
      level: "error",
      path: source,
      message: "Optional parse property must be a function.",
    });
  }

  if (
    isJsonResponseTransformShape(transform) &&
    transform.parse !== undefined &&
    transform.requestMatch === undefined
  ) {
    issues.push({
      level: "warning",
      path: source,
      message: "JSON response transforms should define requestMatch(...) to avoid conservative match-all prefetch behavior.",
    });
  }

  return issues;
}

export async function validateHookDirectory(directory: string): Promise<ValidationResult> {
  const discovery = await discoverHookDirectory(directory);
  const issues: ValidationIssue[] = [];
  const seenNames = new Map<string, string>();
  let hookCount = 0;

  if (!discovery.exists) {
    return {
      valid: true,
      issues,
      hookCount: 0,
      fileCount: 0,
    };
  }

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
      const transforms = normalizeHookModuleExport(defaultExport, relativePath);

      for (const [index, transform] of transforms.entries()) {
        const source = transforms.length === 1 ? relativePath : `${relativePath}#${index}`;
        const shapeIssues = validateTransformShape(transform, source);

        issues.push(...shapeIssues);

        if (!isObjectLike(transform) || typeof transform.name !== "string" || transform.name.trim().length === 0) {
          continue;
        }

        const existing = seenNames.get(transform.name);
        if (existing) {
          issues.push({
            level: "error",
            path: source,
            message: `Duplicate transform name "${transform.name}". Already defined in ${existing}.`,
          });
          continue;
        }

        seenNames.set(transform.name, source);
        hookCount += 1;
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

  return {
    valid: issues.every((issue) => issue.level !== "error"),
    issues,
    hookCount,
    fileCount: discovery.supportedFiles.length,
  };
}

export function isProxyTransform(value: unknown): value is ProxyTransform {
  return validateTransformShape(value, "transform").every((issue) => issue.level !== "error");
}
