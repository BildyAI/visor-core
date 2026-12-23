import { z } from "zod";

import { validate, VisorError } from "../../contract.ts";
import type { Ports } from "../ports.ts";

import { normalizeJson } from "./json.ts";
import type { JsonWithOptionalFields } from "./json.ts";
import { systemSchema } from "./schema.ts";
import type { KnowledgeSystem } from "./schema.ts";

export type Digest = Ports["digest"];

export function identify(digest: Digest, domain: string, ...parts: JsonWithOptionalFields[]): string {
  return digest(JSON.stringify(normalizeJson(["visor-knowledge", domain, ...parts])));
}

export function checkVersion(value: unknown, field: string, supported: number): void {
  const header = validate(z.object({ [field]: z.number().int() }), value);
  if (header[field] !== supported) {
    throw new VisorError("unsupported-version");
  }
}

export function checkSystem(expected: KnowledgeSystem, actual: KnowledgeSystem): void {
  const { workspaceId, projectId, systemId } = validate(systemSchema, expected);
  if (workspaceId !== actual.workspaceId || projectId !== actual.projectId || systemId !== actual.systemId) {
    throw new VisorError("not-found");
  }
}

export function indexUnique<T>(values: T[], keyOf: (value: T) => string): Map<string, T> {
  const index = new Map(values.map((value) => [keyOf(value), value]));
  if (index.size !== values.length) {
    throw new VisorError("invalid-input");
  }

  return index;
}

export function resolve<TKey, T>(index: ReadonlyMap<TKey, T>, key: TKey): T {
  const value = index.get(key);
  if (value === undefined) {
    throw new VisorError("invalid-input");
  }

  return value;
}
