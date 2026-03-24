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
  buildDownstreamResponseHeaders,
  buildUpstreamRequestHeaders,
  buildUpstreamUrl,
  canHaveBody,
  classifyProxyFailure,
  createUpstreamSignals,
  getRequestId,
  getRequestNetworkContext,
  shouldEmitProxyEvent,
} from "./proxy";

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

    try {
      const requestHeaders = buildUpstreamRequestHeaders({
        request,
        requestId,
        targetOrigin,
        networkContext,
      });

      const upstreamResponse = await fetch(upstreamUrl.toString(), {
        method: request.method,
        headers: requestHeaders,
        body: canHaveBody(request.method) ? request.body : undefined,
        redirect: "manual",
        decompress: false,
        signal: upstreamSignals.signal,
      });

      const responseHeaders = buildDownstreamResponseHeaders(
        upstreamResponse.headers,
        requestId,
      );

      const durationMs = Math.round(performance.now() - startedAt);
      logger.set({
        status: upstreamResponse.status,
        durationMs,
      });

      if (shouldEmitProxyEvent(upstreamResponse.status, durationMs, PROXY_SLOW_REQUEST_MS)) {
        logger.emit();
      }

      return new Response(upstreamResponse.body, {
        status: upstreamResponse.status,
        statusText: upstreamResponse.statusText,
        headers: responseHeaders,
      });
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
});
