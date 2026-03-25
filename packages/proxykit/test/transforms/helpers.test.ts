import { describe, expect, test } from "bun:test";
import { replaceRequest, replaceResponse } from "../../src/transforms/helpers";

describe("replaceRequest", () => {
  test("drops the existing body when method changes to GET without explicit body override", async () => {
    const original = new Request("http://proxy.local/items", {
      method: "POST",
      body: "payload",
    });

    const replaced = replaceRequest(original, { method: "GET" });

    expect(replaced.method).toBe("GET");
    expect(await replaced.text()).toBe("");
  });
});

describe("replaceResponse", () => {
  test("supports explicitly clearing the body with null", async () => {
    const original = new Response("payload", {
      status: 200,
      headers: {
        "content-length": "7",
        etag: "\"abc\"",
      },
    });

    const replaced = replaceResponse(original, { body: null, status: 204 });

    expect(replaced.status).toBe(204);
    expect(replaced.headers.get("content-length")).toBeNull();
    expect(replaced.headers.get("etag")).toBeNull();
    expect(await replaced.text()).toBe("");
  });
});
