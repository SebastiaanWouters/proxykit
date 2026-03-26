#!/usr/bin/env bun
import packageJson from "../../package.json" with { type: "json" };
import { loadConfig } from "../cli/load-config";
import { normalizeRuntimeConfig } from "../runtime/config";
import { startProxyServer } from "../runtime/server";
import type { ValidationIssue } from "../transforms/validate";

type CliCommand = "serve" | "validate" | "help" | "version";

interface CliOptions {
  command: CliCommand;
  configPath?: string;
  cwd?: string;
  stdout?: Pick<typeof console, "log" | "error">;
}

const CLI_VERSION = packageJson.version;

function formatIssue(issue: ValidationIssue) {
  return `[${issue.level}] ${issue.path}: ${issue.message}`;
}

function usage() {
  return [
    `proxykit ${CLI_VERSION}`,
    "Usage: proxykit <serve|validate> [--config path]",
    "       proxykit <--help|--version>",
  ].join("\n");
}

export function parseCliArgs(argv: string[]) {
  const [command, ...rest] = argv;

  if (!command || command === "help" || command === "--help" || command === "-h") {
    return { command: "help" } satisfies Pick<CliOptions, "command">;
  }

  if (command === "version" || command === "--version" || command === "-v") {
    return { command: "version" } satisfies Pick<CliOptions, "command">;
  }

  if (command !== "serve" && command !== "validate") {
    throw new Error(usage());
  }

  let configPath: string | undefined;

  for (let index = 0; index < rest.length; index += 1) {
    const argument = rest[index];

    if (argument === "--config") {
      configPath = rest[index + 1];
      index += 1;
      continue;
    }

    throw new Error(`Unknown argument: ${argument}`);
  }

  if (rest.includes("--config") && !configPath) {
    throw new Error("--config requires a path value.");
  }

  return {
    command,
    configPath,
  } satisfies Pick<CliOptions, "command" | "configPath">;
}

export async function runCli(options: CliOptions) {
  const stdout = options.stdout ?? console;

  if (options.command === "help") {
    stdout.log(usage());
    return 0;
  }

  if (options.command === "version") {
    stdout.log(`proxykit ${CLI_VERSION}`);
    return 0;
  }

  const loadedConfig = await loadConfig({
    cwd: options.cwd,
    configPath: options.configPath,
  });
  const { config, validation } = await normalizeRuntimeConfig(loadedConfig);

  for (const issue of validation.issues) {
    const line = formatIssue(issue);
    if (issue.level === "error") {
      stdout.error(line);
    } else {
      stdout.log(line);
    }
  }

  if (!validation.valid) {
    stdout.error(
      `Validation failed. hooks=${validation.hookCount} files=${validation.fileCount} config=${loadedConfig.configPath}`,
    );
    return 1;
  }

  if (options.command === "validate") {
    stdout.log(
      `Validation passed. hooks=${validation.hookCount} files=${validation.fileCount} config=${loadedConfig.configPath}`,
    );
    return 0;
  }

  if (!config) {
    stdout.error(`Config could not be normalized: ${loadedConfig.configPath}`);
    return 1;
  }

  startProxyServer(config, validation);
  stdout.log(
    `Serving proxykit config=${loadedConfig.configPath} port=${config.server.port} target=${config.target.origin}`,
  );
  return 0;
}

if (import.meta.main) {
  try {
    const parsed = parseCliArgs(Bun.argv.slice(2));
    const exitCode = await runCli(parsed);

    if (exitCode !== 0 || parsed.command === "validate") {
      process.exit(exitCode);
    }
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
}
