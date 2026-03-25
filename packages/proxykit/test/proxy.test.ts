import { describe, expect, test } from "bun:test";
import {
  buildDownstreamResponseHeaders,
  buildUpstreamRequestHeaders,
  buildUpstreamUrl,
  classifyProxyFailure,
  createUpstreamSignals,
  finalizeDownstreamResponse,
  getRequestNetworkContext,
} from "../src/proxy";

function createServerStub(address: string | null) {
  return {
    requestIP() {
      return address ? { address, family: "IPv4", port: 12345 } : null;
    },
  } as unknown as Bun.Server<unknown>;
}

describe("proxy helpers", () => {
  test("buildUpstreamUrl keeps path and query while switching origin", () => {
    const upstreamUrl = buildUpstreamUrl(
      new URL("http://public.example.com/api/users?page=2&active=true"),
      new URL("http://backend.internal:3000"),
    );

    expect(upstreamUrl.toString()).toBe(
      "http://backend.internal:3000/api/users?page=2&active=true",
    );
  });

  test("getRequestNetworkContext ignores inbound forwarded headers when trust is disabled", () => {
    const request = new Request("http://proxy.local/orders", {
      headers: {
        host: "public.example.com",
        "x-forwarded-for": "203.0.113.10",
        "x-forwarded-host": "spoofed.example.com",
        "x-forwarded-proto": "https",
        "x-forwarded-port": "443",
      },
    });

    const networkContext = getRequestNetworkContext({
      request,
      server: createServerStub("198.51.100.25"),
      incomingUrl: new URL(request.url),
      trustForwardHeaders: "never",
    });

    expect(networkContext.trustProxyHeaders).toBe(false);
    expect(networkContext.peerIp).toBe("198.51.100.25");
    expect(networkContext.clientIp).toBe("198.51.100.25");
    expect(networkContext.forwardedFor).toBe("198.51.100.25");
    expect(networkContext.forwardedHost).toBe("public.example.com");
    expect(networkContext.forwardedProto).toBe("http");
    expect(networkContext.forwardedPort).toBe("80");
  });

  test("getRequestNetworkContext trusts inbound forwarded headers from local/private peers in auto mode", () => {
    const request = new Request("http://proxy.local/orders", {
      headers: {
        host: "internal-proxy.local",
        "x-forwarded-for": "203.0.113.10",
        "x-forwarded-host": "app.example.com",
        "x-forwarded-proto": "https",
        "x-forwarded-port": "443",
      },
    });

    const networkContext = getRequestNetworkContext({
      request,
      server: createServerStub("10.0.0.4"),
      incomingUrl: new URL(request.url),
      trustForwardHeaders: "auto",
    });

    expect(networkContext.trustProxyHeaders).toBe(true);
    expect(networkContext.peerIp).toBe("10.0.0.4");
    expect(networkContext.clientIp).toBe("203.0.113.10");
    expect(networkContext.forwardedFor).toBe("203.0.113.10, 10.0.0.4");
    expect(networkContext.forwardedHost).toBe("app.example.com");
    expect(networkContext.forwardedProto).toBe("https");
    expect(networkContext.forwardedPort).toBe("443");
  });

  test("buildUpstreamRequestHeaders strips hop-by-hop headers and rewrites forwarded headers", () => {
    const request = new Request("http://proxy.local/upload", {
      method: "POST",
      headers: {
        host: "public.example.com:9642",
        authorization: "Bearer secret",
        cookie: "session=abc",
        "accept-encoding": "gzip, br",
        connection: "keep-alive, x-hop-token",
        "x-hop-token": "drop-me",
        "content-length": "999",
        "x-forwarded-for": "203.0.113.10",
      },
      body: "hello",
    });

    const networkContext = getRequestNetworkContext({
      request,
      server: createServerStub("10.0.0.4"),
      incomingUrl: new URL(request.url),
      trustForwardHeaders: "auto",
    });

    const headers = buildUpstreamRequestHeaders({
      request,
      requestId: "req-123",
      targetOrigin: new URL("http://backend.internal:3000"),
      networkContext,
    });

    expect(headers.get("host")).toBe("backend.internal:3000");
    expect(headers.get("authorization")).toBe("Bearer secret");
    expect(headers.get("cookie")).toBe("session=abc");
    expect(headers.get("accept-encoding")).toBe("gzip, br");
    expect(headers.get("connection")).toBeNull();
    expect(headers.get("x-hop-token")).toBeNull();
    expect(headers.get("content-length")).toBeNull();
    expect(headers.get("x-forwarded-for")).toBe("203.0.113.10, 10.0.0.4");
    expect(headers.get("x-forwarded-host")).toBe("public.example.com:9642");
    expect(headers.get("x-forwarded-proto")).toBe("http");
    expect(headers.get("x-forwarded-port")).toBe("9642");
    expect(headers.get("x-request-id")).toBe("req-123");
  });

  test("buildUpstreamRequestHeaders can force identity encoding for inspectable responses", () => {
    const request = new Request("http://proxy.local/data", {
      headers: {
        host: "public.example.com:9642",
        "accept-encoding": "gzip, br",
      },
    });

    const networkContext = getRequestNetworkContext({
      request,
      server: createServerStub("10.0.0.4"),
      incomingUrl: new URL(request.url),
      trustForwardHeaders: "auto",
    });

    const headers = buildUpstreamRequestHeaders({
      request,
      requestId: "req-identity",
      targetOrigin: new URL("http://backend.internal:3000"),
      networkContext,
      preferIdentityEncoding: true,
    });

    expect(headers.get("accept-encoding")).toBe("identity");
  });

  test("buildDownstreamResponseHeaders preserves multiple set-cookie headers", () => {
    const upstreamHeaders = new Headers();
    upstreamHeaders.set("content-type", "application/json");
    upstreamHeaders.set("connection", "keep-alive, x-response-hop");
    upstreamHeaders.set("x-response-hop", "drop-me");
    upstreamHeaders.append("set-cookie", "session=abc; Path=/; HttpOnly");
    upstreamHeaders.append("set-cookie", "theme=dark; Path=/");

    const headers = buildDownstreamResponseHeaders(upstreamHeaders, "req-456");

    expect(headers.get("content-type")).toBe("application/json");
    expect(headers.get("connection")).toBeNull();
    expect(headers.get("x-response-hop")).toBeNull();
    expect(headers.getAll("set-cookie")).toEqual([
      "session=abc; Path=/; HttpOnly",
      "theme=dark; Path=/",
    ]);
    expect(headers.get("x-request-id")).toBe("req-456");
  });

  test("finalizeDownstreamResponse normalizes transformed responses", async () => {
    const response = finalizeDownstreamResponse(
      new Response("payload", {
        status: 202,
        headers: {
          connection: "keep-alive, x-remove-me",
          "x-remove-me": "drop",
          "content-type": "text/plain",
        },
      }),
      "req-final",
    );

    expect(response.status).toBe(202);
    expect(response.headers.get("connection")).toBeNull();
    expect(response.headers.get("x-remove-me")).toBeNull();
    expect(response.headers.get("x-request-id")).toBe("req-final");
    expect(await response.text()).toBe("payload");
  });

  test("classifyProxyFailure reports client aborts separately from upstream failures", () => {
    const controller = new AbortController();
    const request = new Request("http://proxy.local/tiles/12/2198/1344.mvt", {
      signal: controller.signal,
    });
    const upstreamSignals = createUpstreamSignals(request, 30_000);

    controller.abort();

    expect(
      classifyProxyFailure({
        request,
        timeoutSignal: upstreamSignals.timeoutSignal,
      }),
    ).toEqual({
      kind: "client_abort",
      logStatus: 499,
      responseStatus: 499,
      responseBody: "Client Closed Request",
    });
  });

  test("classifyProxyFailure maps upstream timeouts to 504", async () => {
    const request = new Request("http://proxy.local/api");
    const upstreamSignals = createUpstreamSignals(request, 1);

    await Bun.sleep(10);

    expect(
      classifyProxyFailure({
        request,
        timeoutSignal: upstreamSignals.timeoutSignal,
      }),
    ).toEqual({
      kind: "upstream_timeout",
      logStatus: 504,
      responseStatus: 504,
      responseBody: "Gateway Timeout",
    });
  });

  test("classifyProxyFailure keeps non-timeout upstream fetch failures as 502", () => {
    const request = new Request("http://proxy.local/api");
    const upstreamSignals = createUpstreamSignals(request, 30_000);

    expect(
      classifyProxyFailure({
        request,
        timeoutSignal: upstreamSignals.timeoutSignal,
      }),
    ).toEqual({
      kind: "upstream_fetch",
      logStatus: 502,
      responseStatus: 502,
      responseBody: "Bad Gateway",
    });
  });
});
