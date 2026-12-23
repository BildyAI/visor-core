import { validate, VisorError } from "../../contract.ts";

import {
  checkEvidence,
  componentKey,
  conflicts,
  dependencies,
  dependencyOrder,
  factKey,
  normalizeEvidence,
} from "./evidence.ts";
import { compare } from "./json.ts";
import { checkSystem, checkVersion, identify, indexUnique, resolve } from "./records.ts";
import type { Digest } from "./records.ts";
import { candidatesOf, checkRelation, collectRelations } from "./relations.ts";
import type { KnowledgeRelation } from "./relations.ts";
import { modelInput, modelRecord } from "./schema.ts";
import type { KnowledgeModelInput, KnowledgeModelRecord, KnowledgeSystem } from "./schema.ts";

interface Versioned {
  id: string;
  versionId: string;
}

export type KnowledgeSource = KnowledgeModelInput["sources"][number] & Versioned;
export type KnowledgeComponent = KnowledgeModelInput["components"][number] & Versioned & { sourceId: string };
export type KnowledgeFact = KnowledgeModelInput["facts"][number] & Versioned & {
  subjectId: string;
  targetId: string | null;
  originSourceId: string;
  conflicting?: boolean;
};

export interface KnowledgeModel {
  schemaVersion: 2;
  versionId: string;
  system: KnowledgeSystem;
  sources: KnowledgeSource[];
  components: KnowledgeComponent[];
  facts: KnowledgeFact[];
  relations: KnowledgeRelation[];
}

function normalize(data: KnowledgeModelInput): KnowledgeModelInput {
  for (const source of data.sources) {
    if (source.status === undefined) {
      delete source.status;
    }
  }
  for (const fact of data.facts) {
    if (fact.relation === undefined) {
      delete fact.relation;
    }
    candidatesOf(fact).sort((left, right) => compare(componentKey(left), componentKey(right)));
    if (fact.evidence) {
      fact.evidence = normalizeEvidence(fact.evidence);
    } else {
      delete fact.evidence;
    }
  }
  data.sources.sort((left, right) => compare(left.key, right.key));
  data.components.sort((left, right) => compare(componentKey(left), componentKey(right)));
  data.facts.sort((left, right) => compare(factKey(left), factKey(right)));

  return data;
}

function materialize(digest: Digest, record: KnowledgeModelRecord): KnowledgeModel {
  const { schemaVersion, versionId, data } = record;
  const { system } = data;
  const sources = record.data.sources.map((source): KnowledgeSource => {
    const id = identify(digest, "source", system, source.key);

    return { ...source, id, versionId: identify(digest, "source-version", id, source) };
  });
  const sourceIndex = indexUnique(sources, (source) => source.key);
  const components = record.data.components.map((component): KnowledgeComponent => {
    const source = resolve(sourceIndex, component.sourceKey);
    const id = identify(digest, "component", source.id, component.componentKey);

    return {
      ...component,
      id,
      sourceId: source.id,
      versionId: identify(digest, "component-version", id, source.versionId, component),
    };
  });
  const componentIndex = indexUnique(components, componentKey);
  const conflicting = conflicts(record.data.facts);
  const materialized = new Map<string, KnowledgeFact>();
  for (const fact of dependencyOrder(record.data.facts)) {
    const subject = resolve(componentIndex, componentKey(fact.subject));
    const target = fact.target && resolve(componentIndex, componentKey(fact.target));
    const origin = resolve(sourceIndex, fact.origin.sourceKey);
    checkEvidence(fact, origin);
    const candidates = checkRelation(fact, subject, target, componentIndex, sourceIndex);
    if (fact.evidence?.status === "active" && (resolve(sourceIndex, subject.sourceKey).status === "withdrawn"
      || (target && resolve(sourceIndex, target.sourceKey).status === "withdrawn"))) {
      throw new VisorError("invalid-input");
    }
    const id = identify(digest, "fact", subject.id, fact.key);
    const targetVersion = target?.versionId ?? null;

    const inputs = dependencies(fact).map((ref) => resolve(materialized, factKey(ref)).versionId);
    const versions = [
      subject.versionId,
      targetVersion,
      origin.versionId,
      ...candidates.map((candidate) => candidate.versionId),
    ];
    materialized.set(factKey(fact), {
      ...fact,
      ...(fact.evidence && { conflicting: conflicting.has(fact) }),
      id,
      subjectId: subject.id,
      targetId: target?.id ?? null,
      originSourceId: origin.id,
      versionId: identify(digest, "fact-version", id, ...versions, fact, ...(inputs.length ? [inputs] : [])),
    });
  }
  const facts = record.data.facts.map((fact) => resolve(materialized, factKey(fact)));
  const relations = collectRelations(digest, facts, componentIndex);

  return { schemaVersion, versionId, system, sources, components, facts, relations };
}

export function createKnowledgeModel(digest: Digest, input: KnowledgeModelInput): KnowledgeModelRecord {
  const data = normalize(validate(modelInput, input));
  const versionId = identify(digest, "model-v2", data);
  const record: KnowledgeModelRecord = { schemaVersion: 2, versionId, data };
  materialize(digest, record);

  return record;
}

export function loadKnowledgeModel(digest: Digest, system: KnowledgeSystem, input: unknown) {
  checkVersion(input, "schemaVersion", 2);
  const record = validate(modelRecord, input);
  checkSystem(system, record.data.system);
  if (record.versionId !== identify(digest, "model-v2", normalize(record.data))) {
    throw new VisorError("invalid-input");
  }

  return { record, model: materialize(digest, record) };
}

export function readKnowledgeModel(digest: Digest, system: KnowledgeSystem, input: unknown): KnowledgeModel {
  return loadKnowledgeModel(digest, system, input).model;
}
