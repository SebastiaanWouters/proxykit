import { describe, expect, test } from "bun:test";
import { defineRequestHook } from "../../src/transforms/define";
import { replaceRequest, replaceResponse } from "../../src/transforms/helpers";
import {
  applyRequestHooks,
  applyResponseTransforms,
  createTransformRuntimeHooks,
  evaluateTransformPreflight,
} from "../../src/transforms/runtime";
import type { ParsedResponseContext, ResponseContext } from "../../src/transforms/types";

describe("transform runtime", () => {
  test("applies request hooks before upstream fetch", async () => {
    const hooks = createTransformRuntimeHooks([
      {
        path: "request.ts",
        transform: defineRequestHook({
          name: "rewrite-request",
          transform: ({ request }) => replaceRequest(request, {
            url: "http://proxy.local/api/rewritten?page=2",
            method: "POST",
            headers: {
              ...Object.fromEntries(request.headers.entries()),
              "x-added": "yes",
            },
            body: "updated",
          }),
        }),
      },
    ]);
    const request = new Request("http://proxy.local/api/original?page=1");
    const requestContext = {
      requestId: "req-0",
      request,
      upstreamUrl: new URL("http://upstream.local/api/original?page=1"),
    };

    const result = await applyRequestHooks(requestContext, hooks);

    expect(result.requestContext.request.method).toBe("POST");
    expect(result.requestContext.request.headers.get("x-added")).toBe("yes");
    expect(result.requestContext.upstreamUrl.toString()).toBe(
      "http://upstream.local/api/rewritten?page=2",
    );
    expect(await result.requestContext.request.text()).toBe("updated");
    expect(result.metadata.appliedHookNames).toEqual(["rewrite-request"]);
  });

  test("applies metadata-only response transforms without body inspection", async () => {
    const hooks = createTransformRuntimeHooks([
      {
        path: "status.ts",
        transform: {
          name: "rewrite-status",
          transform: ({ response }: ResponseContext) => replaceResponse(response, {
            status: 201,
            headers: new Headers([
              ...response.headers.entries(),
              ["x-transformed", "yes"],
            ]),
          }),
        },
      },
    ]);
    const request = new Request("http://proxy.local/api/items");
    const requestContext = {
      requestId: "req-1",
      request,
      upstreamUrl: new URL("http://upstream.local/api/items"),
    };
    const preflight = await evaluateTransformPreflight(requestContext, hooks);

    expect(preflight.inspectResponseBody).toBe(false);

    const result = await applyResponseTransforms({
      requestContext,
      upstreamResponse: new Response("ok", {
        status: 200,
        headers: { "content-type": "text/plain" },
      }),
      hooks,
      preflight,
    });

    expect(result.response.status).toBe(201);
    expect(result.response.headers.get("x-transformed")).toBe("yes");
    expect(await result.response.text()).toBe("ok");
    expect(result.metadata.appliedHookNames).toEqual(["rewrite-status"]);
    expect(result.metadata.bodyInspected).toBe(false);
  });

  test("runs matching json hooks with typed parsed body", async () => {
    const hooks = createTransformRuntimeHooks([
      {
        path: "json.ts",
        transform: {
          name: "empty-items-to-404",
          requestMatch: ({ request }) => new URL(request.url).pathname.startsWith("/api/"),
          parse(value) {
            if (!value || typeof value !== "object" || !("items" in value)) {
              throw new Error("Expected items payload");
            }

            return value as { items: unknown[] };
          },
          transform: ({ body, response }: ParsedResponseContext<{ items: unknown[] }>) => {
            if (body.items.length > 0) {
              return undefined;
            }

            return replaceResponse(response, {
              status: 404,
              headers: new Headers(response.headers),
              body: JSON.stringify({ message: "Not found" }),
            });
          },
        },
      },
    ]);
    const request = new Request("http://proxy.local/api/items");
    const requestContext = {
      requestId: "req-2",
      request,
      upstreamUrl: new URL("http://upstream.local/api/items"),
    };
    const preflight = await evaluateTransformPreflight(requestContext, hooks);
    const result = await applyResponseTransforms({
      requestContext,
      upstreamResponse: new Response(JSON.stringify({ items: [] }), {
        status: 200,
        headers: { "content-type": "application/json; charset=utf-8" },
      }),
      hooks,
      preflight,
    });

    expect(preflight.inspectResponseBody).toBe(true);
    expect(result.response.status).toBe(404);
    expect(await result.response.json()).toEqual({ message: "Not found" });
    expect(result.metadata.requestCandidateHookNames).toEqual(["empty-items-to-404"]);
    expect(result.metadata.matchedHookNames).toEqual(["empty-items-to-404"]);
    expect(result.metadata.appliedHookNames).toEqual(["empty-items-to-404"]);
    expect(result.metadata.bodyInspected).toBe(true);
  });

  test("skips json hooks when request preflight finds no candidates", async () => {
    let parseCalls = 0;

    const hooks = createTransformRuntimeHooks([
      {
        path: "json.ts",
        transform: {
          name: "never-runs",
          requestMatch: () => false,
          parse(value) {
            parseCalls += 1;
            return value;
          },
          transform: () => new Response("changed"),
        },
      },
    ]);
    const request = new Request("http://proxy.local/api/items");
    const requestContext = {
      requestId: "req-3",
      request,
      upstreamUrl: new URL("http://upstream.local/api/items"),
    };
    const preflight = await evaluateTransformPreflight(requestContext, hooks);
    const upstreamResponse = new Response(JSON.stringify({ ok: true }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
    const result = await applyResponseTransforms({
      requestContext,
      upstreamResponse,
      hooks,
      preflight,
    });

    expect(preflight.inspectResponseBody).toBe(false);
    expect(parseCalls).toBe(0);
    expect(result.response).toBe(upstreamResponse);
    expect(result.metadata.requestCandidateHookNames).toEqual([]);
    expect(result.metadata.bodyInspected).toBe(false);
  });

  test("hook errors fail open and preserve the current response", async () => {
    const hooks = createTransformRuntimeHooks([
      {
        path: "metadata.ts",
        transform: {
          name: "broken-metadata",
          transform() {
            throw new Error("boom");
          },
        },
      },
      {
        path: "json.ts",
        transform: {
          name: "broken-json",
          parse() {
            throw new Error("bad parse");
          },
          transform: () => new Response("changed"),
        },
      },
    ]);
    const request = new Request("http://proxy.local/api/items");
    const requestContext = {
      requestId: "req-4",
      request,
      upstreamUrl: new URL("http://upstream.local/api/items"),
    };
    const preflight = await evaluateTransformPreflight(requestContext, hooks);
    const upstreamResponse = new Response(JSON.stringify({ items: [] }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
    const result = await applyResponseTransforms({
      requestContext,
      upstreamResponse,
      hooks,
      preflight,
    });

    expect(result.response).toBe(upstreamResponse);
    expect(await result.response.json()).toEqual({ items: [] });
    expect(result.metadata.appliedHookNames).toEqual([]);
    expect(result.metadata.errors).toEqual([
      {
        name: "broken-metadata",
        path: "metadata.ts",
        phase: "transform",
        message: "boom",
      },
      {
        name: "broken-json",
        path: "json.ts",
        phase: "parse",
        message: "bad parse",
      },
    ]);
  });
});
