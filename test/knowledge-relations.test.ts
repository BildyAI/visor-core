import assert from "node:assert/strict";
import { test } from "node:test";

import {
  createKnowledgeModelV2,
  createKnowledgeSnapshotV2,
  readKnowledgeModelV2,
  readKnowledgeSnapshotV2,
  reconcileKnowledgeModelV2,
} from "../src/index.ts";

import { code, subject, system } from "./knowledge-evidence-fixture.ts";
import {
  alternative,
  ambiguous,
  call,
  corroboration,
  handler,
  missing,
  operation,
  payment,
} from "./knowledge-relations-fixture.ts";

await test("путь оплаты типизирован, повторы связи сохраняют код и документацию", () => {
  const record = createKnowledgeModelV2(payment);
  const model = readKnowledgeModelV2(system, record);
  const calls = model.relations.filter(({ kind }) => kind === "calls");
  assert.equal(calls.length, 1);
  const [edge] = calls;
  assert.ok(edge && edge.resolution.status === "resolved");
  assert.equal(model.components.find(({ id }) => id === edge.subjectId)?.kind, "module");
  const operationId = edge.resolution.targetId;
  assert.equal(model.components.find(({ id }) => id === operationId)?.componentKey, "POST /payments");
  const relatedKinds = model.relations.filter(({ resolution }) =>
    resolution.status === "resolved" && resolution.targetId === operationId).map(({ kind }) => kind);
  assert.deepEqual(relatedKinds.sort(), ["calls", "exposes", "implements", "verifies"]);
  const proofs = model.facts.filter(({ id }) => edge.factIds.includes(id));
  assert.deepEqual(proofs.map(({ origin, evidence }) => [origin.kind, evidence?.locator, evidence?.revision]), [
    ["observed", call.evidence.locator, call.evidence.revision],
    ["declared", corroboration.evidence.locator, corroboration.evidence.revision],
  ]);
  assert.ok(proofs.every(({ conflicting }) => conflicting === false));
  const snapshot = createKnowledgeSnapshotV2(system, record, edge.factIds);
  assert.deepEqual(readKnowledgeSnapshotV2(system, record, JSON.parse(JSON.stringify(snapshot))), snapshot);
});

await test("неоднозначная и отсутствующая цели хранят исходные доказательства и различаются", () => {
  const absent = { ...missing, key: "missing" };
  const corroborated = { ...corroboration, target: null, relation: ambiguous.relation };
  const input = { ...payment, facts: [ambiguous, absent, corroborated] };
  const record = createKnowledgeModelV2(input);
  const { relations, facts, components } = readKnowledgeModelV2(system, JSON.parse(JSON.stringify(record)));
  const { resolution: ambiguousResolution } = ambiguous.relation;
  const reversed = { ...ambiguous, relation: { kind: "calls" as const, resolution: {
    ...ambiguousResolution,
    candidates: ambiguousResolution.candidates.toReversed(),
  } } };
  assert.equal(JSON.stringify(createKnowledgeModelV2({
    ...input,
    sources: input.sources.toReversed(),
    components: input.components.toReversed(),
    facts: [corroborated, absent, reversed],
  })), JSON.stringify(record));
  assert.equal(relations.length, 2);
  const ambiguousEdge = relations.find(({ resolution }) => resolution.status === "ambiguous");
  const unresolvedEdge = relations.find(({ resolution }) => resolution.status === "unresolved");
  assert.ok(ambiguousEdge && unresolvedEdge);
  const candidateIds = components.filter(({ componentKey }) =>
    [operation.componentKey, alternative.componentKey].includes(componentKey)).map(({ id }) => id);
  assert.deepEqual(ambiguousEdge.resolution, { status: "ambiguous", reference: "POST /payments", candidateIds });
  assert.deepEqual(unresolvedEdge.resolution, { status: "unresolved", reference: "POST /payments" });
  assert.deepEqual(ambiguousEdge.factIds, facts.filter(({ key }) => key !== absent.key).map(({ id }) => id));
  assert.deepEqual(unresolvedEdge.factIds, facts.filter(({ key }) => key === absent.key).map(({ id }) => id));
  assert.ok(facts.every(({ targetId, evidence, conflicting }) =>
    targetId === null && evidence?.status === "active" && conflicting === true));
});

await test("некорректные типы, направления и состояния цели отклоняются при создании", () => {
  const unknown = { ...operation, componentKey: "unknown" };
  const invalid = [
    { ...call, subject: operation, target: subject },
    { ...call, target: handler },
    { ...call, target: unknown },
    { ...call, target: null },
    { ...call, evidence: undefined },
    { ...call, relation: { ...call.relation, kind: "unknown" } },
    { ...missing, target: operation },
    { ...missing, relation: { kind: "calls", resolution: { status: "unresolved", reference: "" } } },
    { ...missing, relation: { kind: "calls", resolution: { status: "unresolved", reference: "x", extra: true } } },
    ...[[operation], [operation, operation], [operation, unknown], [operation, handler]].map((candidates) => ({
      ...ambiguous,
      relation: { ...ambiguous.relation, resolution: { ...ambiguous.relation.resolution, candidates } },
    })),
  ];
  for (const fact of invalid) {
    const input = { ...payment, facts: [fact] };
    assert.throws(() => Reflect.apply(createKnowledgeModelV2, undefined, [input]), { code: "invalid-input" });
  }
  const record = createKnowledgeModelV2({ ...payment, facts: [call] });
  const corrupt = { ...record, data: { ...record.data, facts: [{ ...call, target: unknown }] } };
  assert.throws(() => readKnowledgeModelV2(system, corrupt), { code: "invalid-input" });
});

await test("сверка обновляет статус разрешения и сохраняет ранее опубликованные подтверждения", () => {
  const input = { ...payment, facts: [ambiguous, { ...ambiguous, key: "old" }] };
  const before = createKnowledgeModelV2(input);
  const next = {
    ...input,
    sources: [code],
    components: payment.components.filter(({ sourceKey }) => sourceKey === code.key),
    facts: [missing],
  };
  assert.throws(() => reconcileKnowledgeModelV2(system, before, { ...next, facts: [ambiguous] }), {
    code: "invalid-input",
  });
  const after = reconcileKnowledgeModelV2(system, before, next);
  const model = readKnowledgeModelV2(system, after);
  assert.deepEqual(model.relations.map(({ resolution }) => resolution.status), ["unresolved"]);
  assert.deepEqual(model.facts.map(({ evidence }) => evidence?.status), ["active", "withdrawn"]);
  assert.deepEqual(model.facts[1]?.evidence?.locator, ambiguous.evidence.locator);
  assert.deepEqual(reconcileKnowledgeModelV2(system, after, next), after);
  const restored = reconcileKnowledgeModelV2(system, after, { ...payment, facts: [call] });
  const restoredModel = readKnowledgeModelV2(system, restored);
  assert.deepEqual(restoredModel.relations.map(({ resolution }) => resolution.status), ["resolved"]);
  const previous = readKnowledgeModelV2(system, before);
  assert.deepEqual(previous.relations.map(({ resolution }) => resolution.status), ["ambiguous"]);
  assert.equal(previous.facts[0]?.id, model.facts[0]?.id);
});
