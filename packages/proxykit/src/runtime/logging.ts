import { createRequestLogger, initLogger, log } from "evlog";
import { createFsDrain } from "evlog/fs";
import type { NormalizedRuntimeConfig } from "./config";

let loggerInitialized = false;

export function resetRuntimeLoggingForTests() {
  loggerInitialized = false;
}

export function initRuntimeLogging(config: NormalizedRuntimeConfig) {
  if (!config.logs.enabled || loggerInitialized) {
    return;
  }

  initLogger({
    env: {
      service: "proxykit",
      environment: Bun.env.NODE_ENV ?? "development",
    },
    pretty: config.logs.pretty,
    drain: createFsDrain({
      dir: config.logs.dir,
      maxFiles: config.logs.retention,
      pretty: config.logs.pretty,
    }),
  });

  loggerInitialized = true;
}

export function createProxyLogger(requestId: string, method: string, path: string) {
  if (!loggerInitialized) {
    return null;
  }

  return createRequestLogger({
    method,
    path,
    requestId,
  });
}

export function logInfo(fields: Record<string, unknown>) {
  if (loggerInitialized) {
    log.info(fields);
  }
}

export function logWarn(fields: Record<string, unknown>) {
  if (loggerInitialized) {
    log.warn(fields);
  }
}
