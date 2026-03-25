import type { Parser } from "./types";

const staleBodyHeaders = [
  "content-encoding",
  "content-length",
  "etag",
] as const;

export function replaceResponse(
  response: Response,
  init: (ResponseInit & { body?: BodyInit | null }) | undefined = undefined,
) {
  const hasBodyOverride = Boolean(
    init && Object.prototype.hasOwnProperty.call(init, "body"),
  );
  const headers = new Headers(init?.headers ?? response.headers);

  if (hasBodyOverride) {
    for (const header of staleBodyHeaders) {
      headers.delete(header);
    }
  }

  return new Response(hasBodyOverride ? init?.body ?? null : response.body, {
    status: init?.status ?? response.status,
    statusText: init?.statusText ?? response.statusText,
    headers,
  });
}

export function unsafeJson<T>(): Parser<T> {
  return (value) => value as T;
}
