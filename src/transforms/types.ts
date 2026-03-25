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

export interface ResponseTransform {
  readonly name: string;
  match?(context: ResponseContext): boolean | Promise<boolean>;
  transform(
    context: ResponseContext,
  ): Response | undefined | Promise<Response | undefined>;
}

export interface JsonResponseTransform<TBody> {
  readonly name: string;
  requestMatch?(context: RequestContext): boolean | Promise<boolean>;
  match?(context: ResponseContext): boolean | Promise<boolean>;
  parse: Parser<TBody>;
  transform(
    context: ParsedResponseContext<TBody>,
  ): Response | undefined | Promise<Response | undefined>;
}

export type ProxyTransform = ResponseTransform | JsonResponseTransform<unknown>;
