import { VisorError } from "../../contract.ts";

import { componentKey } from "./evidence.ts";
import { compare, normalizeJson } from "./json.ts";
import type { KnowledgeComponent, KnowledgeFact, KnowledgeSource } from "./model.ts";
import { identify, indexUnique, resolve } from "./records.ts";
import type { Digest } from "./records.ts";
import type { KnowledgeModelInput, KnowledgeRelationKind } from "./schema.ts";

type Fact = KnowledgeModelInput["facts"][number];
type ComponentKind = KnowledgeComponent["kind"];
type ComponentIndex = ReadonlyMap<string, KnowledgeComponent>;

type Resolution =
  | { status: "resolved"; targetId: string }
  | { status: "ambiguous"; reference: string; candidateIds: string[] }
  | { status: "unresolved"; reference: string };

export interface KnowledgeRelation {
  id: string;
  kind: KnowledgeRelationKind;
  subjectId: string;
  resolution: Resolution;
  factIds: string[];
}

const endpoints: Record<KnowledgeRelationKind, [ComponentKind, ComponentKind[]]> = {
  import: ["module", ["module"]],
  calls: ["module", ["api-operation"]],
  exposes: ["service", ["api-operation"]],
  verifies: ["test", ["module", "api-operation"]],
  implements: ["module", ["api-operation", "business-capability"]],
};

export function candidatesOf({ relation }: Fact) {
  const resolution = relation?.resolution;

  return resolution?.status === "ambiguous" ? resolution.candidates : [];
}

export function checkRelation(
  fact: Fact,
  subject: KnowledgeComponent,
  target: KnowledgeComponent | null,
  components: ComponentIndex,
  sources: ReadonlyMap<string, KnowledgeSource>,
) {
  const { evidence, relation } = fact;
  if (!relation) {
    return [];
  }
  const [from, to] = endpoints[relation.kind];
  const { resolution } = relation;
  if (!evidence || subject.kind !== from || (resolution.status === "resolved") !== (target !== null)) {
    throw new VisorError("invalid-input");
  }
  const candidates = indexUnique(candidatesOf(fact), componentKey);
  const choices = [...candidates.keys()].map((key) => resolve(components, key));
  if ((target ? [target] : choices).some((component) => !to.includes(component.kind)
    || (evidence.status === "active" && resolve(sources, component.sourceKey).status === "withdrawn"))) {
    throw new VisorError("invalid-input");
  }

  return choices;
}

export function collectRelations(
  digest: Digest,
  facts: KnowledgeFact[],
  components: ComponentIndex,
): KnowledgeRelation[] {
  const relations = new Map<string, KnowledgeRelation>();
  for (const fact of facts) {
    if (fact.relation && fact.evidence?.status === "active") {
      const { kind, resolution } = fact.relation;
      const { subjectId } = fact;
      let result: Resolution;
      if (resolution.status === "resolved" && fact.targetId !== null) {
        result = { status: "resolved", targetId: fact.targetId };
      } else if (resolution.status === "ambiguous") {
        const { reference, candidates } = resolution;
        const candidateIds = candidates.map((candidate) => resolve(components, componentKey(candidate)).id);
        result = { status: "ambiguous", reference, candidateIds };
      } else if (resolution.status === "unresolved") {
        result = resolution;
      } else {
        throw new VisorError("invalid-input");
      }
      const key = JSON.stringify(normalizeJson([kind, subjectId, result]));
      const relation = relations.get(key) ?? {
        id: identify(digest, "relation", kind, subjectId, result),
        kind,
        subjectId,
        resolution: result,
        factIds: [],
      };
      relation.factIds.push(fact.id);
      relations.set(key, relation);
    }
  }

  return [...relations.values()].sort((left, right) => compare(left.id, right.id));
}
