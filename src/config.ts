export const LISTEN_PORT = Number(Bun.env.PROXY_PORT ?? 9642);
export const PROXY_SLOW_REQUEST_MS = 1_000;
export const LOG_DIR = ".evlog/logs";
export const LOG_RETENTION_DAYS = 31;
export const UPSTREAM_TIMEOUT_MS = Number(Bun.env.PROXY_UPSTREAM_TIMEOUT_MS ?? 30_000);

const targetUrlValue = Bun.env.PROXY_TARGET_URL ?? Bun.env.TARGET_URL;

if (!targetUrlValue) {
  throw new Error(
    "Missing target URL. Set PROXY_TARGET_URL (or TARGET_URL), for example: http://localhost:3000",
  );
}

const parsedTargetOrigin = new URL(targetUrlValue);

if (!["http:", "https:"].includes(parsedTargetOrigin.protocol)) {
  throw new Error(
    `Unsupported target URL protocol: ${parsedTargetOrigin.protocol}. Use http:// or https://`,
  );
}

if (parsedTargetOrigin.pathname !== "/" || parsedTargetOrigin.search || parsedTargetOrigin.hash) {
  throw new Error(
    "PROXY_TARGET_URL must be an origin only, without path, query, or hash. Example: http://localhost:3000",
  );
}

export const targetOrigin = parsedTargetOrigin;
