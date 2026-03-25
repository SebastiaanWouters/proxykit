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
} from "../proxy";
import type { ValidationResult } from "../transforms/validate";
import {
  applyRequestHooks,
  applyResponseTransforms,
  createTransformRuntimeHooks,
  evaluateTransformPreflight,
} from "../transforms/runtime";
import type { NormalizedRuntimeConfig } from "./config";
import { createProxyLogger, initRuntimeLogging, logInfo, logWarn } from "./logging";

export function startProxyServer(
  config: NormalizedRuntimeConfig,
  validation: ValidationResult,
) {
  initRuntimeLogging(config);

  const runtimeHooks = createTransformRuntimeHooks(config.hooks);

  for (const issue of validation.issues) {
    if (issue.level === "warning") {
      logWarn({
        event: "hook-validation-warning",
        configPath: config.source.configPath,
        path: issue.path,
        message: issue.message,
      });
    }
  }

  const server = Bun.serve({
    port: config.server.port,
    async fetch(request, serverInstance) {
      const startedAt = performance.now();
      const requestId = getRequestId(request);
      const incomingUrl = new URL(request.url);
      const baseUpstreamUrl = buildUpstreamUrl(incomingUrl, config.target);
      const logger = createProxyLogger(requestId, request.method, incomingUrl.pathname);
      const initialRequestContext = {
        requestId,
        request,
        upstreamUrl: baseUpstreamUrl,
      };
      const requestHookResult = await applyRequestHooks(initialRequestContext, runtimeHooks);
      const requestContext = requestHookResult.requestContext;
      const networkContext = getRequestNetworkContext({
        request: requestContext.request,
        server: serverInstance,
        incomingUrl: new URL(requestContext.request.url),
        trustForwardHeaders: config.server.trustForwardHeaders,
      });

      logger?.set({
        proxy: {
          upstream: requestContext.upstreamUrl.origin,
          upstreamUrl: requestContext.upstreamUrl.toString(),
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

      const upstreamSignals = createUpstreamSignals(requestContext.request, config.server.upstreamTimeoutMs);
      const transformPreflight = await evaluateTransformPreflight(requestContext, runtimeHooks);

      try {
        const requestHeaders = buildUpstreamRequestHeaders({
          request: requestContext.request,
          requestId,
          targetOrigin: config.target,
          networkContext,
          preferIdentityEncoding: transformPreflight.inspectResponseBody,
        });

        const upstreamResponse = await fetch(requestContext.upstreamUrl.toString(), {
          method: requestContext.request.method,
          headers: requestHeaders,
          body: canHaveBody(requestContext.request.method)
            ? requestContext.request.body
            : undefined,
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
        logger?.set({
          status: downstreamResponse.status,
          durationMs,
          hooks: {
            requestMatched: requestHookResult.metadata.matchedHookNames,
            requestApplied: requestHookResult.metadata.appliedHookNames,
            requestSkipped: requestHookResult.metadata.skippedHookNames,
            responseCandidates: transformResult.metadata.requestCandidateHookNames,
            responseMatched: transformResult.metadata.matchedHookNames,
            responseApplied: transformResult.metadata.appliedHookNames,
            responseSkipped: transformResult.metadata.skippedHookNames,
            bodyInspected: transformResult.metadata.bodyInspected,
            errorCount:
              requestHookResult.metadata.errors.length +
              transformResult.metadata.errors.length,
            errors: [
              ...requestHookResult.metadata.errors,
              ...transformResult.metadata.errors,
            ],
          },
        });

        if (logger && shouldEmitProxyEvent(
          downstreamResponse.status,
          durationMs,
          config.server.slowRequestMs,
        )) {
          logger.emit();
        }

        return downstreamResponse;
      } catch (error) {
        const durationMs = Math.round(performance.now() - startedAt);
        const proxyError = error instanceof Error ? error : new Error(String(error));
        const failure = classifyProxyFailure({
          request: requestContext.request,
          timeoutSignal: upstreamSignals.timeoutSignal,
        });

        if (logger) {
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

  logInfo({
    event: "proxy-started",
    listenPort: server.port,
    targetOrigin: config.target.origin,
    slowRequestThresholdMs: config.server.slowRequestMs,
    upstreamTimeoutMs: config.server.upstreamTimeoutMs,
    forwardedHeaderTrustMode: config.server.trustForwardHeaders,
    logDir: config.logs.dir,
    retentionDays: config.logs.retention,
    hooksDir: config.hooksDir,
    hooksLoaded: config.hooks.length,
    requestHooksLoaded: runtimeHooks.requestHooks.length,
    responseHooksLoaded: runtimeHooks.responseTransforms.length,
    jsonResponseHooksLoaded: runtimeHooks.jsonResponseTransforms.length,
    hookValidationWarnings: validation.issues.filter((issue) => issue.level === "warning").length,
  });

  return server;
}
