import type {
  JsonResponseHook,
  JsonResponseTransform,
  RequestHook,
  ResponseHook,
  ResponseTransform,
} from "./types";

type HookKind = "request" | "response" | "json-response";

const REQUEST_HOOK_KIND: HookKind = "request";
const RESPONSE_HOOK_KIND: HookKind = "response";
const JSON_RESPONSE_HOOK_KIND: HookKind = "json-response";

function withKind<T extends object>(value: T, kind: HookKind): T {
  return {
    ...value,
    __proxykitKind: kind,
  } as T;
}

export function defineRequestHook(hook: RequestHook): RequestHook {
  return withKind(hook, REQUEST_HOOK_KIND);
}

export function defineResponseHook(hook: ResponseHook): ResponseHook;
export function defineResponseHook<TBody>(
  hook: JsonResponseHook<TBody>,
): JsonResponseHook<TBody>;
export function defineResponseHook<TBody>(
  hook: ResponseHook | JsonResponseHook<TBody>,
) {
  return withKind(
    hook,
    "parse" in hook ? JSON_RESPONSE_HOOK_KIND : RESPONSE_HOOK_KIND,
  );
}

export function defineResponseTransform(
  transform: ResponseTransform,
): ResponseTransform {
  return withKind(transform, RESPONSE_HOOK_KIND);
}

export function defineJsonResponseTransform<TBody>(
  transform: JsonResponseTransform<TBody>,
): JsonResponseTransform<TBody> {
  return withKind(transform, JSON_RESPONSE_HOOK_KIND);
}
