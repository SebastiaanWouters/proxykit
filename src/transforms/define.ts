import type { JsonResponseTransform, ResponseTransform } from "./types";

export function defineResponseTransform(
  transform: ResponseTransform,
): ResponseTransform {
  return transform;
}

export function defineJsonResponseTransform<TBody>(
  transform: JsonResponseTransform<TBody>,
): JsonResponseTransform<TBody> {
  return transform;
}
