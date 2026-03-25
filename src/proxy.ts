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

function getPeerIp(request: Request, server: Bun.Server<unknown>) {
  return server.requestIP(request)?.address ?? null;
}

function isIpv4InCidr(ip: string, cidrBase: string, prefix: number) {
  const ipParts = ip.split(".").map(Number);
  const baseParts = cidrBase.split(".").map(Number);

  if (ipParts.length !== 4 || baseParts.length !== 4 || ipParts.some(Number.isNaN)) {
    return false;
  }

  let ipValue = 0;
  let baseValue = 0;

  for (let index = 0; index < 4; index += 1) {
    ipValue = (ipValue << 8) + ipParts[index]!;
    baseValue = (baseValue << 8) + baseParts[index]!;
  }

  const mask = prefix === 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0;
  return (ipValue & mask) === (baseValue & mask);
}

function isTrustedProxyPeer(peerIp: string | null, trustMode: "always" | "never" | "auto") {
  if (trustMode === "always") {
    return true;
  }

  if (trustMode === "never" || !peerIp) {
    return false;
  }

  if (peerIp === "::1" || peerIp === "0:0:0:0:0:0:0:1") {
    return true;
  }

  if (peerIp.startsWith("::ffff:")) {
    return isTrustedProxyPeer(peerIp.slice(7), "auto");
  }

  if (peerIp.includes(":")) {
    return (
      peerIp.startsWith("fc") ||
      peerIp.startsWith("fd") ||
      peerIp.startsWith("fe80:")
    );
  }

  return (
    peerIp.startsWith("127.") ||
    isIpv4InCidr(peerIp, "10.0.0.0", 8) ||
    isIpv4InCidr(peerIp, "172.16.0.0", 12) ||
    isIpv4InCidr(peerIp, "192.168.0.0", 16) ||
    isIpv4InCidr(peerIp, "169.254.0.0", 16)
  );
}

function getFirstForwardedForValue(forwardedForHeader: string | null) {
  return forwardedForHeader?.split(",")[0]?.trim() || null;
}

function buildForwardedForHeader(
  existingForwardedFor: string | null,
  peerIp: string | null,
  trustForwardHeaders: boolean,
) {
  if (trustForwardHeaders && existingForwardedFor) {
    return peerIp ? `${existingForwardedFor}, ${peerIp}` : existingForwardedFor;
  }

  return peerIp;
}

function getForwardedHost(request: Request, incomingUrl: URL, trustForwardHeaders: boolean) {
  return trustForwardHeaders
    ? request.headers.get("x-forwarded-host") ?? request.headers.get("host") ?? incomingUrl.host
    : request.headers.get("host") ?? incomingUrl.host;
}

function getForwardedProto(request: Request, incomingUrl: URL, trustForwardHeaders: boolean) {
  return trustForwardHeaders
    ? request.headers.get("x-forwarded-proto") ?? getRequestProtocol(incomingUrl)
    : getRequestProtocol(incomingUrl);
}

function getForwardedPort(
  request: Request,
  forwardedHost: string,
  forwardedProto: string,
  trustForwardHeaders: boolean,
) {
  if (trustForwardHeaders) {
    return request.headers.get("x-forwarded-port") ?? parseForwardedPort(forwardedHost, forwardedProto);
  }

  return parseForwardedPort(forwardedHost, forwardedProto);
}

export function getRequestNetworkContext({
  request,
  server,
  incomingUrl,
  trustForwardHeaders,
}: {
  request: Request;
  server: Bun.Server<unknown>;
  incomingUrl: URL;
  trustForwardHeaders: "always" | "never" | "auto";
}) {
  const peerIp = getPeerIp(request, server);
  const trustProxyHeaders = isTrustedProxyPeer(peerIp, trustForwardHeaders);
  const incomingForwardedFor = request.headers.get("x-forwarded-for");
  const forwardedHost = getForwardedHost(request, incomingUrl, trustProxyHeaders);
  const forwardedProto = getForwardedProto(request, incomingUrl, trustProxyHeaders);
  const forwardedPort = getForwardedPort(
    request,
    forwardedHost,
    forwardedProto,
    trustProxyHeaders,
  );
  const forwardedFor = buildForwardedForHeader(
    incomingForwardedFor,
    peerIp,
    trustProxyHeaders,
  );
  const clientIp = trustProxyHeaders
    ? getFirstForwardedForValue(incomingForwardedFor) ?? peerIp
    : peerIp;

  return {
    peerIp,
    clientIp,
    forwardedFor,
    forwardedHost,
    forwardedProto,
    forwardedPort,
    trustProxyHeaders,
  };
}

export function buildUpstreamRequestHeaders({
  request,
  requestId,
  targetOrigin,
  networkContext,
  preferIdentityEncoding = false,
}: {
  request: Request;
  requestId: string;
  targetOrigin: URL;
  networkContext: ReturnType<typeof getRequestNetworkContext>;
  preferIdentityEncoding?: boolean;
}) {
  const excludedHeaders = new Set([
    ...hopByHopRequestHeaders,
    ...overwrittenForwardingHeaders,
  ]);
  const headers = copyHeadersExcluding(request.headers, excludedHeaders);

  headers.set("host", targetOrigin.host);
  headers.set("x-forwarded-host", networkContext.forwardedHost);
  headers.set("x-forwarded-proto", networkContext.forwardedProto);
  headers.set("x-request-id", requestId);

  if (networkContext.forwardedPort) {
    headers.set("x-forwarded-port", networkContext.forwardedPort);
  }

  if (networkContext.forwardedFor) {
    headers.set("x-forwarded-for", networkContext.forwardedFor);
  }

  if (preferIdentityEncoding) {
    headers.set("accept-encoding", "identity");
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

export function finalizeDownstreamResponse(response: Response, requestId: string) {
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers: buildDownstreamResponseHeaders(response.headers, requestId),
  });
}

export function createUpstreamSignals(request: Request, upstreamTimeoutMs: number) {
  const timeoutSignal = AbortSignal.timeout(upstreamTimeoutMs);

  return {
    timeoutSignal,
    signal: AbortSignal.any([
      request.signal,
      timeoutSignal,
    ]),
  };
}

export type ProxyFailureKind =
  | "client_abort"
  | "upstream_timeout"
  | "upstream_fetch";

export function classifyProxyFailure({
  request,
  timeoutSignal,
}: {
  request: Request;
  timeoutSignal: AbortSignal;
}): {
  kind: ProxyFailureKind;
  logStatus: number;
  responseStatus: number;
  responseBody: string;
} {
  if (request.signal.aborted) {
    return {
      kind: "client_abort",
      logStatus: 499,
      responseStatus: 499,
      responseBody: "Client Closed Request",
    };
  }

  if (timeoutSignal.aborted) {
    return {
      kind: "upstream_timeout",
      logStatus: 504,
      responseStatus: 504,
      responseBody: "Gateway Timeout",
    };
  }

  return {
    kind: "upstream_fetch",
    logStatus: 502,
    responseStatus: 502,
    responseBody: "Bad Gateway",
  };
}

export function shouldEmitProxyEvent(status: number, durationMs: number, slowRequestMs: number) {
  return status >= 400 || durationMs >= slowRequestMs;
}
