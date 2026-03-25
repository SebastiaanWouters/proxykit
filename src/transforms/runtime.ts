import type { LoadedHook } from "./loader";
import type {
  HookKind,
  JsonResponseHook,
  ParsedResponseContext,
  RequestContext,
  RequestHook,
  ResponseContext,
  ResponseHook,
} from "./types";

export interface RuntimeHookError {
  name: string;
  path: string;
  phase: "requestMatch" | "match" | "jsonParse" | "parse" | "transform";
  message: string;
}

export interface JsonHookCandidate {
  name: string;
  path: string;
  transform: JsonResponseHook<unknown>;
}

export interface RequestRuntimeHook {
  name: string;
  path: string;
  transform: RequestHook;
}

export interface TransformRuntimeHooks {
  requestHooks: RequestRuntimeHook[];
  responseTransforms: Array<{
    name: string;
    path: string;
    transform: ResponseHook;
  }>;
  jsonResponseTransforms: JsonHookCandidate[];
}

export interface RequestHookRunResult {
  requestContext: RequestContext;
  metadata: {
    matchedHookNames: string[];
    appliedHookNames: string[];
    skippedHookNames: string[];
    errors: RuntimeHookError[];
  };
}

export interface TransformPreflightResult {
  inspectResponseBody: boolean;
  candidateHooks: JsonHookCandidate[];
  errors: RuntimeHookError[];
}

export interface TransformRunResult {
  response: Response;
  metadata: {
    requestCandidateHookNames: string[];
    matchedHookNames: string[];
    appliedHookNames: string[];
    skippedHookNames: string[];
    bodyInspected: boolean;
    errors: RuntimeHookError[];
  };
}

function toErrorMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

function isHookKind(value: unknown): value is HookKind {
  return value === "request" || value === "response" || value === "json-response";
}

function getHookKind(hook: RequestHook | ResponseHook | JsonResponseHook<unknown>) {
  const maybeTaggedHook = hook as unknown as Record<string, unknown>;

  if (isHookKind(maybeTaggedHook.kind)) {
    return maybeTaggedHook.kind;
  }

  if (isHookKind(maybeTaggedHook.__proxykitKind)) {
    return maybeTaggedHook.__proxykitKind;
  }

  if ("parse" in hook) {
    return "json-response";
  }

  return "response";
}

function isJsonResponseTransform(
  transform: RequestHook | ResponseHook | JsonResponseHook<unknown>,
): transform is JsonResponseHook<unknown> {
  return getHookKind(transform) === "json-response";
}

function isJsonContentType(contentType: string | null) {
  if (!contentType) {
    return false;
  }

  const normalized = contentType.split(";", 1)[0]?.trim().toLowerCase() ?? "";
  return normalized === "application/json" || normalized.endsWith("+json");
}

async function parseJsonResponseBody(response: Response) {
  const rawBody = await response.clone().text();
  return JSON.parse(rawBody);
}

async function matchesRequestPhase(
  hook: RequestRuntimeHook,
  context: RequestContext,
  errors: RuntimeHookError[],
) {
  try {
    return await hook.transform.match?.(context) ?? true;
  } catch (error) {
    errors.push({
      name: hook.name,
      path: hook.path,
      phase: "match",
      message: toErrorMessage(error),
    });
    return false;
  }
}

async function matchesResponsePhase(
  hook: {
    name: string;
    path: string;
    transform: ResponseHook | JsonResponseHook<unknown>;
  },
  context: ResponseContext,
  errors: RuntimeHookError[],
) {
  try {
    return await hook.transform.match?.(context) ?? true;
  } catch (error) {
    errors.push({
      name: hook.name,
      path: hook.path,
      phase: "match",
      message: toErrorMessage(error),
    });
    return false;
  }
}

export function createTransformRuntimeHooks(hooks: LoadedHook[]): TransformRuntimeHooks {
  const requestHooks: TransformRuntimeHooks["requestHooks"] = [];
  const responseTransforms: TransformRuntimeHooks["responseTransforms"] = [];
  const jsonResponseTransforms: TransformRuntimeHooks["jsonResponseTransforms"] = [];

  for (const hook of hooks) {
    if (isJsonResponseTransform(hook.transform)) {
      jsonResponseTransforms.push({
        name: hook.transform.name,
        path: hook.path,
        transform: hook.transform,
      });
      continue;
    }

    if (getHookKind(hook.transform) === "request") {
      requestHooks.push({
        name: hook.transform.name,
        path: hook.path,
        transform: hook.transform as RequestHook,
      });
      continue;
    }

    responseTransforms.push({
      name: hook.transform.name,
      path: hook.path,
      transform: hook.transform as ResponseHook,
    });
  }

  return {
    requestHooks,
    responseTransforms,
    jsonResponseTransforms,
  };
}

export async function applyRequestHooks(
  requestContext: RequestContext,
  hooks: TransformRuntimeHooks,
): Promise<RequestHookRunResult> {
  const matchedHookNames: string[] = [];
  const appliedHookNames: string[] = [];
  const skippedHookNames: string[] = [];
  const errors: RuntimeHookError[] = [];

  let currentContext = requestContext;

  for (const hook of hooks.requestHooks) {
    const matches = await matchesRequestPhase(hook, currentContext, errors);

    if (!matches) {
      skippedHookNames.push(hook.name);
      continue;
    }

    matchedHookNames.push(hook.name);

    try {
      const nextRequest = await hook.transform.transform(currentContext);

      if (!nextRequest) {
        skippedHookNames.push(hook.name);
        continue;
      }

      const nextRequestUrl = new URL(nextRequest.url);

      if (nextRequestUrl.origin !== new URL(currentContext.request.url).origin) {
        errors.push({
          name: hook.name,
          path: hook.path,
          phase: "transform",
          message: "Request hooks may rewrite path, query, headers, method, and body, but may not change origin.",
        });
        skippedHookNames.push(hook.name);
        continue;
      }

      currentContext = {
        ...currentContext,
        request: nextRequest,
        upstreamUrl: new URL(
          nextRequestUrl.pathname + nextRequestUrl.search,
          currentContext.upstreamUrl,
        ),
      };
      appliedHookNames.push(hook.name);
    } catch (error) {
      errors.push({
        name: hook.name,
        path: hook.path,
        phase: "transform",
        message: toErrorMessage(error),
      });
      skippedHookNames.push(hook.name);
    }
  }

  return {
    requestContext: currentContext,
    metadata: {
      matchedHookNames,
      appliedHookNames,
      skippedHookNames,
      errors,
    },
  };
}

export async function evaluateTransformPreflight(
  requestContext: RequestContext,
  hooks: TransformRuntimeHooks,
): Promise<TransformPreflightResult> {
  const candidateHooks: JsonHookCandidate[] = [];
  const errors: RuntimeHookError[] = [];

  for (const hook of hooks.jsonResponseTransforms) {
    try {
      const matches = await hook.transform.requestMatch?.(requestContext) ?? true;
      if (matches) {
        candidateHooks.push(hook);
      }
    } catch (error) {
      errors.push({
        name: hook.name,
        path: hook.path,
        phase: "requestMatch",
        message: toErrorMessage(error),
      });
      candidateHooks.push(hook);
    }
  }

  return {
    inspectResponseBody: candidateHooks.length > 0,
    candidateHooks,
    errors,
  };
}

export async function applyResponseTransforms({
  requestContext,
  upstreamResponse,
  hooks,
  preflight,
}: {
  requestContext: RequestContext;
  upstreamResponse: Response;
  hooks: TransformRuntimeHooks;
  preflight: TransformPreflightResult;
}): Promise<TransformRunResult> {
  const errors = [...preflight.errors];
  const requestCandidateHookNames = preflight.candidateHooks.map((hook) => hook.name);
  const matchedHookNames: string[] = [];
  const appliedHookNames: string[] = [];
  const skippedHookNames: string[] = [];

  let response = upstreamResponse;

  for (const hook of hooks.responseTransforms) {
    const context: ResponseContext = {
      ...requestContext,
      response,
    };

    const matches = await matchesResponsePhase(hook, context, errors);
    if (!matches) {
      skippedHookNames.push(hook.name);
      continue;
    }

    matchedHookNames.push(hook.name);

    try {
      const nextResponse = await hook.transform.transform(context);
      if (nextResponse) {
        response = nextResponse;
        appliedHookNames.push(hook.name);
      } else {
        skippedHookNames.push(hook.name);
      }
    } catch (error) {
      errors.push({
        name: hook.name,
        path: hook.path,
        phase: "transform",
        message: toErrorMessage(error),
      });
      skippedHookNames.push(hook.name);
    }
  }

  const matchingJsonHooks: JsonHookCandidate[] = [];

  if (isJsonContentType(response.headers.get("content-type"))) {
    for (const hook of preflight.candidateHooks) {
      const context: ResponseContext = {
        ...requestContext,
        response,
      };

      const matches = await matchesResponsePhase(hook, context, errors);
      if (matches) {
        matchingJsonHooks.push(hook);
        matchedHookNames.push(hook.name);
      } else {
        skippedHookNames.push(hook.name);
      }
    }
  } else {
    skippedHookNames.push(...preflight.candidateHooks.map((hook) => hook.name));
  }

  if (matchingJsonHooks.length === 0) {
    return {
      response,
      metadata: {
        requestCandidateHookNames,
        matchedHookNames,
        appliedHookNames,
        skippedHookNames,
        bodyInspected: false,
        errors,
      },
    };
  }

  for (const hook of matchingJsonHooks) {
    if (!isJsonContentType(response.headers.get("content-type"))) {
      skippedHookNames.push(hook.name);
      continue;
    }

    let parsedBody: unknown;

    try {
      parsedBody = await parseJsonResponseBody(response);
    } catch (error) {
      errors.push({
        name: hook.name,
        path: hook.path,
        phase: "jsonParse",
        message: toErrorMessage(error),
      });
      skippedHookNames.push(hook.name);
      continue;
    }

    let body: unknown;

    try {
      body = hook.transform.parse(parsedBody);
    } catch (error) {
      errors.push({
        name: hook.name,
        path: hook.path,
        phase: "parse",
        message: toErrorMessage(error),
      });
      skippedHookNames.push(hook.name);
      continue;
    }

    const context: ParsedResponseContext<unknown> = {
      ...requestContext,
      response,
      body,
    };

    try {
      const nextResponse = await hook.transform.transform(context);
      if (nextResponse) {
        response = nextResponse;
        appliedHookNames.push(hook.name);
      } else {
        skippedHookNames.push(hook.name);
      }
    } catch (error) {
      errors.push({
        name: hook.name,
        path: hook.path,
        phase: "transform",
        message: toErrorMessage(error),
      });
      skippedHookNames.push(hook.name);
    }
  }

  return {
    response,
    metadata: {
      requestCandidateHookNames,
      matchedHookNames,
      appliedHookNames,
      skippedHookNames,
      bodyInspected: true,
      errors,
    },
  };
}
