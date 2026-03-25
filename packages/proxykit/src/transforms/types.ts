export interface RequestContext {
  requestId: string;
  request: Request;
  upstreamUrl: URL;
}

export interface ResponseContext extends RequestContext {
  response: Response;
}

export interface ParsedResponseContext<TBody> extends ResponseContext {
  body: TBody;
}

export type Parser<T> = (value: unknown) => T;

export type HookKind = "request" | "response" | "json-response";

export interface RequestHook {
  readonly name: string;
  readonly kind?: "request";
  match?(context: RequestContext): boolean | Promise<boolean>;
  transform(
    context: RequestContext,
  ): Request | undefined | Promise<Request | undefined>;
}

export interface ResponseHook {
  readonly name: string;
  readonly kind?: "response";
  match?(context: ResponseContext): boolean | Promise<boolean>;
  transform(
    context: ResponseContext,
  ): Response | undefined | Promise<Response | undefined>;
}

export interface JsonResponseHook<TBody> {
  readonly name: string;
  readonly kind?: "json-response";
  requestMatch?(context: RequestContext): boolean | Promise<boolean>;
  match?(context: ResponseContext): boolean | Promise<boolean>;
  parse: Parser<TBody>;
  transform(
    context: ParsedResponseContext<TBody>,
  ): Response | undefined | Promise<Response | undefined>;
}

export type ProxyHook = RequestHook | ResponseHook | JsonResponseHook<unknown>;

export type ResponseTransform = ResponseHook;
export type JsonResponseTransform<TBody> = JsonResponseHook<TBody>;
export type ProxyTransform = ProxyHook;
