import type { Parser } from "./types";

const staleBodyHeaders = [
  "content-encoding",
  "content-length",
  "etag",
] as const;

function canMethodHaveBody(method: string) {
  const normalizedMethod = method.toUpperCase();
  return normalizedMethod !== "GET" && normalizedMethod !== "HEAD";
}

export function replaceRequest(
  request: Request,
  init: (RequestInit & { url?: string | URL }) | undefined = undefined,
) {
  const hasBodyOverride = Boolean(
    init && Object.prototype.hasOwnProperty.call(init, "body"),
  );
  const method = init?.method ?? request.method;
  const shouldDropExistingBody = !hasBodyOverride && !canMethodHaveBody(method);
  const headers = new Headers(init?.headers ?? request.headers);

  if (hasBodyOverride || shouldDropExistingBody) {
    headers.delete("content-length");
  }

  return new Request(init?.url ?? request.url, {
    method,
    headers,
    body: hasBodyOverride
      ? init?.body ?? null
      : shouldDropExistingBody
        ? undefined
        : request.body,
    redirect: init?.redirect ?? request.redirect,
    signal: init?.signal ?? request.signal,
  });
}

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
