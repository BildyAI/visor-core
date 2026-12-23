import { validate, VisorError } from "../../contract.ts";

import { componentKey, factKey, sameResource } from "./evidence.ts";
import { createKnowledgeModel, loadKnowledgeModel } from "./model.ts";
import { checkSystem, indexUnique, resolve } from "./records.ts";
import type { Digest } from "./records.ts";
import { candidatesOf } from "./relations.ts";
import { modelInput } from "./schema.ts";
import type { KnowledgeModelInput, KnowledgeModelRecord, KnowledgeSystem } from "./schema.ts";

type Fact = KnowledgeModelInput["facts"][number];

function endpointsOf(fact: Fact) {
  return [fact.subject, ...(fact.target ? [fact.target] : candidatesOf(fact))];
}

function retain(fact: Fact, sourceMissing: boolean, componentMissing: boolean): Fact[] {
  const { evidence } = fact;
  if (!evidence) {
    return fact.origin.kind === "manual" ? [fact] : [];
  }
  if (evidence.status === "withdrawn" || (evidence.status === "active"
    && evidence.method.kind === "manual" && !sourceMissing && !componentMissing)) {
    return [fact];
  }

  return [{ ...fact, evidence: { ...evidence, status: sourceMissing ? "withdrawn" : "superseded" } }];
}

export function reconcileKnowledgeModel(
  digest: Digest,
  system: KnowledgeSystem,
  previous: unknown,
  input: KnowledgeModelInput,
): KnowledgeModelRecord {
  const { record } = loadKnowledgeModel(digest, system, previous);
  const next = validate(modelInput, input);
  checkSystem(system, next.system);
  const sources = indexUnique(next.sources, ({ key }) => key);
  const components = indexUnique(next.components, componentKey);
  const facts = indexUnique(next.facts, factKey);
  if (next.sources.some(({ status }) => status !== undefined)) {
    throw new VisorError("invalid-input");
  }
  for (const component of next.components) {
    resolve(sources, component.sourceKey);
  }
  for (const fact of next.facts) {
    resolve(sources, fact.origin.sourceKey);
    for (const endpoint of endpointsOf(fact)) {
      resolve(components, componentKey(endpoint));
    }
    if (fact.evidence?.status !== "active") {
      throw new VisorError("invalid-input");
    }
  }

  const retained = record.data.facts.flatMap((fact) => {
    const replacement = facts.get(factKey(fact));
    if (replacement) {
      if (replacement.origin.kind !== fact.origin.kind || replacement.origin.sourceKey !== fact.origin.sourceKey) {
        throw new VisorError("invalid-input");
      }

      return [];
    }
    const endpoints = endpointsOf(fact);
    const sourceMissing = !sources.has(fact.origin.sourceKey)
      || endpoints.some(({ sourceKey }) => !sources.has(sourceKey));
    const componentMissing = endpoints.some((endpoint) => !components.has(componentKey(endpoint)));

    return retain(fact, sourceMissing, componentMissing);
  });
  const withdrawn = record.data.sources.flatMap((source) => {
    const replacement = sources.get(source.key);
    if (replacement && !sameResource(source.resource, replacement.resource)) {
      throw new VisorError("invalid-input");
    }

    return replacement ? [] : [{ ...source, status: "withdrawn" as const }];
  });

  return createKnowledgeModel(digest, {
    ...next,
    sources: [...next.sources, ...withdrawn],
    components: [...next.components, ...record.data.components.filter((item) => !components.has(componentKey(item)))],
    facts: [...next.facts, ...retained],
  });
}
