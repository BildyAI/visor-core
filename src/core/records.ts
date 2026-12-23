import { contextSchema, modelSchema, sameRevision, VisorError } from "../contract.ts";
import type { ContextSnapshot, Model, Revision } from "../contract.ts";

import type { Ports, StoredRecord } from "./ports.ts";

// В v1 в хеш входит исходная строка JSON, включая порядок полей и экранирование.
function recordId(owner: string, body: string, digest: Ports["digest"]): string {
  return digest(JSON.stringify([owner, body]));
}

export function encode(
  owner: string,
  data: Model | Omit<ContextSnapshot, "contextId">,
  digest: Ports["digest"],
): StoredRecord {
  const body = JSON.stringify(data);

  return { id: recordId(owner, body, digest), body };
}

function decode(owner: string, { id, body }: StoredRecord, digest: Ports["digest"]): unknown {
  if (recordId(owner, body, digest) !== id) {
    throw new VisorError("temporarily-unavailable");
  }

  return JSON.parse(body);
}

export function decodeModel(owner: string, record: StoredRecord, digest: Ports["digest"]): Model {
  return modelSchema.parse(decode(owner, record, digest));
}

export function decodeContext(
  owner: string,
  revision: Revision,
  record: StoredRecord,
  digest: Ports["digest"],
): ContextSnapshot {
  const data = contextSchema.parse(decode(owner, record, digest));
  if (!sameRevision(data.revision, revision)
    || data.sources.some((source) => !sameRevision(source.revision, revision))) {
    throw new VisorError("stale-revision");
  }

  return { contextId: record.id, ...data };
}
