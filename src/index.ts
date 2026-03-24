const LISTEN_PORT = Number(Bun.env.PROXY_PORT ?? 9642);
const targetUrlValue = Bun.env.PROXY_TARGET_URL ?? Bun.env.TARGET_URL;

if (!targetUrlValue) {
  throw new Error(
    "Missing target URL. Set PROXY_TARGET_URL (or TARGET_URL), for example: http://localhost:3000",
  );
}

const targetOrigin = new URL(targetUrlValue);

const hopByHopRequestHeaders = new Set([
  "connection",
  "content-length",
  "host",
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

function buildTargetUrl(requestUrl: URL) {
  const url = new URL(requestUrl.pathname + requestUrl.search, targetOrigin);
  return url;
}

function copyHeaders(
  input: Headers,
  excludedHeaders: Set<string>,
  extraHeaders: Record<string, string> = {},
) {
  const headers = new Headers();

  for (const [key, value] of input.entries()) {
    if (excludedHeaders.has(key.toLowerCase())) {
      continue;
    }

    headers.set(key, value);
  }

  for (const [key, value] of Object.entries(extraHeaders)) {
    headers.set(key, value);
  }

  return headers;
}

function canHaveBody(method: string) {
  return method !== "GET" && method !== "HEAD";
}

const server = Bun.serve({
  port: LISTEN_PORT,
  async fetch(request) {
    const incomingUrl = new URL(request.url);
    const upstreamUrl = buildTargetUrl(incomingUrl);

    const requestHeaders = copyHeaders(request.headers, hopByHopRequestHeaders, {
      host: targetOrigin.host,
      "x-forwarded-for": request.headers.get("x-forwarded-for") ?? incomingUrl.hostname,
      "x-forwarded-host": request.headers.get("host") ?? incomingUrl.host,
      "x-forwarded-proto": incomingUrl.protocol.replace(":", ""),
    });

    const upstreamRequest = new Request(upstreamUrl, {
      method: request.method,
      headers: requestHeaders,
      body: canHaveBody(request.method) ? request.body : undefined,
      duplex: canHaveBody(request.method) ? "half" : undefined,
      redirect: "manual",
    });

    const upstreamResponse = await fetch(upstreamRequest);
    const responseHeaders = copyHeaders(
      upstreamResponse.headers,
      hopByHopResponseHeaders,
    );

    return new Response(upstreamResponse.body, {
      status: upstreamResponse.status,
      statusText: upstreamResponse.statusText,
      headers: responseHeaders,
    });
  },
  error(error) {
    console.error("Proxy request failed", error);

    return new Response("Bad Gateway", {
      status: 502,
      headers: {
        "content-type": "text/plain; charset=utf-8",
      },
    });
  },
});

console.log(
  `Simple proxy listening on http://localhost:${server.port} -> ${targetOrigin.origin}`,
);
