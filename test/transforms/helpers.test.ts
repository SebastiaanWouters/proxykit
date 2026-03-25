import { describe, expect, test } from "bun:test";
import { replaceResponse } from "../../src/transforms/helpers";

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
