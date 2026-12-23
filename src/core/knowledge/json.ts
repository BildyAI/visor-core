import { z } from "zod";

export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
export type JsonWithOptionalFields = null | boolean | number | string | JsonWithOptionalFields[]
  | { [key: string]: JsonWithOptionalFields | undefined };

function isJson(value: unknown, ancestors: Set<object>): value is Json {
  if (value === null || typeof value === "string" || typeof value === "boolean") {
    return true;
  }
  if (typeof value === "number") {
    return Number.isFinite(value);
  }
  if (typeof value !== "object" || ancestors.has(value)) {
    return false;
  }
  if (!Array.isArray(value) && Object.getPrototypeOf(value) !== Object.prototype
    && Object.getPrototypeOf(value) !== null) {
    return false;
  }

  ancestors.add(value);
  const children: unknown[] = Array.isArray(value) ? Array.from(value) : Object.values(value);
  const valid = children.every((child) => isJson(child, ancestors));
  ancestors.delete(value);

  return valid;
}

export const jsonSchema = z.custom<Json>((value) => isJson(value, new Set()));

export function compare(left: string, right: string): number {
  if (left < right) {
    return -1;
  }

  return Number(left > right);
}

export function normalizeJson(value: JsonWithOptionalFields): Json {
  if (value === null || typeof value !== "object") {
    return value === 0 ? 0 : value;
  }
  if (Array.isArray(value)) {
    return value.map(normalizeJson);
  }
  const entries = Object.entries(value).sort(([left], [right]) => compare(left, right));

  return Object.fromEntries(entries.flatMap(([key, item]) => item === undefined ? [] : [[key, normalizeJson(item)]]));
}
