import { VisorError } from "../../contract.ts";

import { compare, normalizeJson } from "./json.ts";
import { indexUnique, resolve } from "./records.ts";
import type { ComponentRef, FactRef, KnowledgeEvidence, KnowledgeModelInput } from "./schema.ts";

type Fact = KnowledgeModelInput["facts"][number];
type Source = KnowledgeModelInput["sources"][number];

export function componentKey({ sourceKey, componentKey: key }: ComponentRef): string {
  return JSON.stringify([sourceKey, key]);
}

export function factKey({ subject, key }: FactRef): string {
  return JSON.stringify([subject.sourceKey, subject.componentKey, key]);
}

export function normalizeEvidence(evidence: KnowledgeEvidence): KnowledgeEvidence {
  const { locator, method } = evidence;
  const { path, range, pointer } = locator;
  if (method.kind === "inferred") {
    method.inputs.sort((left, right) => compare(factKey(left), factKey(right)));
  }

  return { ...evidence, locator: { path, ...(range && { range }), ...(pointer && { pointer }) } };
}

export function sameResource(left: Source["resource"], right: Source["resource"]): boolean {
  return left.provider === right.provider && left.instance === right.instance && left.id === right.id;
}

export function checkEvidence({ evidence, origin }: Fact, source: Source): void {
  if (!evidence) {
    return;
  }
  const { method, resource, revision, status } = evidence;
  if (method.kind !== origin.kind || !sameResource(resource, source.resource)) {
    throw new VisorError("invalid-input");
  }
  if (status === "active" && (source.status === "withdrawn" || (method.kind !== "manual"
    && (resource.path !== source.resource.path || revision.kind !== source.revision.kind
      || revision.sha !== source.revision.sha)))) {
    throw new VisorError("invalid-input");
  }
}

export function dependencies(fact: Fact): FactRef[] {
  const method = fact.evidence?.method;

  return method?.kind === "inferred" ? method.inputs : [];
}

export function dependencyOrder(facts: Fact[]): Fact[] {
  const index = indexUnique(facts, factKey);
  const pending = new Map<Fact, number>();
  const dependents = new Map<Fact, Fact[]>();
  const ready: Fact[] = [];
  for (const fact of facts) {
    const refs = indexUnique(dependencies(fact), factKey);
    pending.set(fact, refs.size);
    if (refs.size === 0) {
      ready.push(fact);
    }
    for (const key of refs.keys()) {
      const input = resolve(index, key);
      if (!input.evidence || (fact.evidence?.status === "active" && input.evidence.status !== "active")) {
        throw new VisorError("invalid-input");
      }
      const linked = dependents.get(input) ?? [];
      linked.push(fact);
      dependents.set(input, linked);
    }
  }
  const ordered: Fact[] = [];
  for (let fact = ready.pop(); fact; fact = ready.pop()) {
    ordered.push(fact);
    for (const dependent of dependents.get(fact) ?? []) {
      const count = resolve(pending, dependent) - 1;
      pending.set(dependent, count);
      if (count === 0) {
        ready.push(dependent);
      }
    }
  }
  if (ordered.length !== facts.length) {
    throw new VisorError("invalid-input");
  }

  return ordered;
}

export function conflicts(facts: Fact[]): Set<Fact> {
  const groups = new Map<string, Map<string, Fact[]>>();
  for (const fact of facts) {
    if (fact.evidence?.status === "active") {
      const group = factKey({ subject: fact.subject, key: fact.evidence.claimKey });
      const value = JSON.stringify(normalizeJson([fact.target, fact.value, fact.relation ?? null]));
      const variants = groups.get(group) ?? new Map<string, Fact[]>();
      const matches = variants.get(value) ?? [];
      matches.push(fact);
      variants.set(value, matches);
      groups.set(group, variants);
    }
  }

  return new Set([...groups.values()].filter(({ size }) => size > 1).flatMap((group) => [...group.values()].flat()));
}
