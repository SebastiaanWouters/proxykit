import { createRequestLogger, initLogger, log } from "evlog";
import { createFsDrain } from "evlog/fs";
import {
  FORWARDED_HEADER_TRUST_MODE,
  LISTEN_PORT,
  LOG_DIR,
  LOG_RETENTION_DAYS,
  PROXY_SLOW_REQUEST_MS,
  UPSTREAM_TIMEOUT_MS,
  targetOrigin,
} from "./config";
import {
  buildUpstreamRequestHeaders,
  buildUpstreamUrl,
  canHaveBody,
  classifyProxyFailure,
  createUpstreamSignals,
  finalizeDownstreamResponse,
  getRequestId,
  getRequestNetworkContext,
  shouldEmitProxyEvent,
} from "./proxy";
import { loadHooks } from "./transforms/loader";
import {
  applyResponseTransforms,
  createTransformRuntimeHooks,
  evaluateTransformPreflight,
} from "./transforms/runtime";
import { validateHookDirectory } from "./transforms/validate";

const DEFAULT_HOOKS_DIR = "./proxy-hooks";

initLogger({
  env: {
    service: "motis-proxy",
    environment: Bun.env.NODE_ENV ?? "development",
  },
  pretty: Bun.env.NODE_ENV !== "production",
  drain: createFsDrain({
    dir: LOG_DIR,
    maxFiles: LOG_RETENTION_DAYS,
    pretty: false,
  }),
});

const hookValidation = await validateHookDirectory(DEFAULT_HOOKS_DIR);

if (!hookValidation.valid) {
  const details = hookValidation.issues
    .map((issue) => `[${issue.level}] ${issue.path}: ${issue.message}`)
    .join("\n");

  throw new Error(
    `Invalid hooks directory: ${DEFAULT_HOOKS_DIR}\n${details}`,
  );
}

const loadedHooks = await loadHooks(DEFAULT_HOOKS_DIR);
const runtimeHooks = createTransformRuntimeHooks(loadedHooks.hooks);

for (const issue of hookValidation.issues) {
  if (issue.level === "warning") {
    log.warn({
      event: "hook-validation-warning",
      hooksDir: DEFAULT_HOOKS_DIR,
      path: issue.path,
      message: issue.message,
    });
  }
}

const server = Bun.serve({
  port: LISTEN_PORT,
  async fetch(request, server) {
    const startedAt = performance.now();
    const incomingUrl = new URL(request.url);
    const upstreamUrl = buildUpstreamUrl(incomingUrl, targetOrigin);
    const requestId = getRequestId(request);
    const networkContext = getRequestNetworkContext({
      request,
      server,
      incomingUrl,
      trustForwardHeaders: FORWARDED_HEADER_TRUST_MODE,
    });

    const logger = createRequestLogger({
      method: request.method,
      path: incomingUrl.pathname,
      requestId,
    });

    logger.set({
      proxy: {
        upstream: upstreamUrl.origin,
        upstreamUrl: upstreamUrl.toString(),
        trustForwardHeaders: networkContext.trustProxyHeaders,
      },
      network: {
        peerIp: networkContext.peerIp,
        clientIp: networkContext.clientIp,
        forwardedHost: networkContext.forwardedHost,
        forwardedProto: networkContext.forwardedProto,
        forwardedPort: networkContext.forwardedPort,
      },
    });

    const upstreamSignals = createUpstreamSignals(request, UPSTREAM_TIMEOUT_MS);
    const requestContext = {
      requestId,
      request,
      upstreamUrl,
    };
    const transformPreflight = await evaluateTransformPreflight(requestContext, runtimeHooks);

    try {
      const requestHeaders = buildUpstreamRequestHeaders({
        request,
        requestId,
        targetOrigin,
        networkContext,
        preferIdentityEncoding: transformPreflight.inspectResponseBody,
      });

      const upstreamResponse = await fetch(upstreamUrl.toString(), {
        method: request.method,
        headers: requestHeaders,
        body: canHaveBody(request.method) ? request.body : undefined,
        redirect: "manual",
        decompress: false,
        signal: upstreamSignals.signal,
      });

      const transformResult = await applyResponseTransforms({
        requestContext,
        upstreamResponse,
        hooks: runtimeHooks,
        preflight: transformPreflight,
      });
      const downstreamResponse = finalizeDownstreamResponse(
        transformResult.response,
        requestId,
      );

      const durationMs = Math.round(performance.now() - startedAt);
      logger.set({
        status: downstreamResponse.status,
        durationMs,
        transform: {
          requestCandidateHooks: transformResult.metadata.requestCandidateHookNames,
          matchedHooks: transformResult.metadata.matchedHookNames,
          appliedHooks: transformResult.metadata.appliedHookNames,
          skippedHooks: transformResult.metadata.skippedHookNames,
          bodyInspected: transformResult.metadata.bodyInspected,
          errorCount: transformResult.metadata.errors.length,
          errors: transformResult.metadata.errors,
        },
      });

      if (shouldEmitProxyEvent(downstreamResponse.status, durationMs, PROXY_SLOW_REQUEST_MS)) {
        logger.emit();
      }

      return downstreamResponse;
    } catch (error) {
      const durationMs = Math.round(performance.now() - startedAt);
      const proxyError = error instanceof Error ? error : new Error(String(error));
      const failure = classifyProxyFailure({
        request,
        timeoutSignal: upstreamSignals.timeoutSignal,
      });

      if (failure.kind === "client_abort") {
        logger.set({
          status: failure.logStatus,
          durationMs,
          failure: {
            kind: failure.kind,
          },
        });
        logger.emit();
      } else {
        logger.error(proxyError, {
          status: failure.logStatus,
          durationMs,
          failure: {
            kind: failure.kind,
          },
        });
        logger.emit();
      }

      return new Response(failure.responseBody, {
        status: failure.responseStatus,
        headers: {
          "content-type": "text/plain; charset=utf-8",
          "x-request-id": requestId,
        },
      });
    }
  },
});

log.info({
  event: "proxy-started",
  listenPort: server.port,
  targetOrigin: targetOrigin.origin,
  slowRequestThresholdMs: PROXY_SLOW_REQUEST_MS,
  upstreamTimeoutMs: UPSTREAM_TIMEOUT_MS,
  forwardedHeaderTrustMode: FORWARDED_HEADER_TRUST_MODE,
  logDir: LOG_DIR,
  retentionDays: LOG_RETENTION_DAYS,
  hooksDir: DEFAULT_HOOKS_DIR,
  hooksLoaded: loadedHooks.hooks.length,
  hookFilesLoaded: loadedHooks.files.length,
  responseHooksLoaded: runtimeHooks.responseTransforms.length,
  jsonResponseHooksLoaded: runtimeHooks.jsonResponseTransforms.length,
  hookValidationWarnings: hookValidation.issues.filter((issue) => issue.level === "warning").length,
});
