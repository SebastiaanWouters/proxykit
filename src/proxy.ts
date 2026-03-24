const hopByHopRequestHeaders = new Set([
  "connection",
  "content-length",
  "keep-alive",
  "proxy-authenticate",
  "proxy-authorization",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade",
]);

const hopByHopResponseHeaders = new Set([
  "connection",
  "keep-alive",
  "proxy-authenticate",
  "proxy-authorization",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade",
]);

const overwrittenForwardingHeaders = new Set([
  "host",
  "x-forwarded-for",
  "x-forwarded-host",
  "x-forwarded-port",
  "x-forwarded-proto",
  "x-request-id",
]);

export function buildUpstreamUrl(requestUrl: URL, targetOrigin: URL) {
  return new URL(requestUrl.pathname + requestUrl.search, targetOrigin);
}

export function canHaveBody(method: string) {
  return method !== "GET" && method !== "HEAD";
}

export function getRequestId(request: Request) {
  return request.headers.get("x-request-id") ?? crypto.randomUUID();
}

function getConnectionHeaderTokens(headers: Headers) {
  const tokens = new Set<string>();

  const connection = headers.get("connection");
  if (!connection) {
    return tokens;
  }

  for (const token of connection.split(",")) {
    const normalizedToken = token.trim().toLowerCase();
    if (normalizedToken) {
      tokens.add(normalizedToken);
    }
  }

  return tokens;
}

function shouldExcludeHeader(
  key: string,
  excludedHeaders: Set<string>,
  connectionTokens: Set<string>,
) {
  const normalizedKey = key.toLowerCase();
  return excludedHeaders.has(normalizedKey) || connectionTokens.has(normalizedKey);
}

function copyHeadersExcluding(input: Headers, excludedHeaders: Set<string>) {
  const headers = new Headers();
  const connectionTokens = getConnectionHeaderTokens(input);

  for (const [key, value] of input.entries()) {
    if (shouldExcludeHeader(key, excludedHeaders, connectionTokens)) {
      continue;
    }

    headers.set(key, value);
  }

  return headers;
}

function getRequestProtocol(requestUrl: URL) {
  return requestUrl.protocol.replace(":", "");
}

function parseForwardedPort(host: string | null, protocol: string) {
  if (host) {
    if (host.startsWith("[")) {
      const closingBracketIndex = host.indexOf("]");
      if (closingBracketIndex !== -1) {
        const remainder = host.slice(closingBracketIndex + 1);
        if (remainder.startsWith(":")) {
          return remainder.slice(1);
        }
      }
    }

    const lastColonIndex = host.lastIndexOf(":");
    if (lastColonIndex !== -1 && host.indexOf(":") === lastColonIndex) {
      return host.slice(lastColonIndex + 1);
    }
  }

  if (protocol === "https") {
    return "443";
  }

  if (protocol === "http") {
    return "80";
  }

  return null;
}

function getClientIp(request: Request, server: Bun.Server) {
  return server.requestIP(request)?.address ?? null;
}

export function buildUpstreamRequestHeaders({
  request,
  server,
  incomingUrl,
  requestId,
  targetOrigin,
}: {
  request: Request;
  server: Bun.Server;
  incomingUrl: URL;
  requestId: string;
  targetOrigin: URL;
}) {
  const excludedHeaders = new Set([
    ...hopByHopRequestHeaders,
    ...overwrittenForwardingHeaders,
  ]);
  const headers = copyHeadersExcluding(request.headers, excludedHeaders);

  const protocol = getRequestProtocol(incomingUrl);
  const forwardedHost = request.headers.get("host") ?? incomingUrl.host;
  const forwardedPort = parseForwardedPort(forwardedHost, protocol);
  const clientIp = getClientIp(request, server);

  headers.set("host", targetOrigin.host);
  headers.set("x-forwarded-host", forwardedHost);
  headers.set("x-forwarded-proto", protocol);
  headers.set("x-request-id", requestId);

  if (forwardedPort) {
    headers.set("x-forwarded-port", forwardedPort);
  }

  if (clientIp) {
    headers.set("x-forwarded-for", clientIp);
  }

  return headers;
}

export function buildDownstreamResponseHeaders(
  upstreamHeaders: Headers,
  requestId: string,
) {
  const headers = copyHeadersExcluding(upstreamHeaders, hopByHopResponseHeaders);
  const setCookies = upstreamHeaders.getAll("set-cookie");

  if (setCookies.length > 0) {
    headers.delete("set-cookie");
    for (const setCookie of setCookies) {
      headers.append("set-cookie", setCookie);
    }
  }

  headers.set("x-request-id", requestId);

  return headers;
}

export function createUpstreamSignal(request: Request, upstreamTimeoutMs: number) {
  return AbortSignal.any([
    request.signal,
    AbortSignal.timeout(upstreamTimeoutMs),
  ]);
}

export function shouldEmitProxyEvent(status: number, durationMs: number, slowRequestMs: number) {
  return status >= 400 || durationMs >= slowRequestMs;
}
