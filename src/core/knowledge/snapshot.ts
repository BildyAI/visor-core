import { validate, VisorError } from "../../contract.ts";

import { compare } from "./json.ts";
import { readKnowledgeModel } from "./model.ts";
import type { KnowledgeModel } from "./model.ts";
import { checkSystem, checkVersion, identify } from "./records.ts";
import type { Digest } from "./records.ts";
import { snapshotBody, snapshotRecord } from "./schema.ts";
import type { KnowledgeSnapshot, KnowledgeSystem } from "./schema.ts";

function checkSelection(model: KnowledgeModel, { data }: KnowledgeSnapshot): void {
  const available = new Set(model.facts.map(({ id }) => id));
  if (model.versionId !== data.modelVersionId
    || new Set(data.factIds).size !== data.factIds.length
    || data.factIds.some((id) => !available.has(id))) {
    throw new VisorError("invalid-input");
  }
}

export function createKnowledgeSnapshot(
  digest: Digest,
  system: KnowledgeSystem,
  modelRecord: unknown,
  factIds: readonly string[],
): KnowledgeSnapshot {
  const model = readKnowledgeModel(digest, system, modelRecord);
  const data = validate(snapshotBody, { system: model.system, modelVersionId: model.versionId, factIds });
  data.factIds.sort(compare);
  const snapshot: KnowledgeSnapshot = { formatVersion: 1, snapshotId: identify(digest, "snapshot-v1", data), data };
  checkSelection(model, snapshot);

  return snapshot;
}

export function readKnowledgeSnapshot(
  digest: Digest,
  system: KnowledgeSystem,
  modelRecord: unknown,
  input: unknown,
): KnowledgeSnapshot {
  checkVersion(input, "formatVersion", 1);
  const snapshot = validate(snapshotRecord, input);
  checkSystem(system, snapshot.data.system);
  snapshot.data.factIds.sort(compare);
  if (snapshot.snapshotId !== identify(digest, "snapshot-v1", snapshot.data)) {
    throw new VisorError("invalid-input");
  }
  checkSelection(readKnowledgeModel(digest, system, modelRecord), snapshot);

  return snapshot;
}
