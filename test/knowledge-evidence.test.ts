import assert from "node:assert/strict";
import { test } from "node:test";

import {
  createKnowledgeModelV2,
  createKnowledgeSnapshotV2,
  readKnowledgeModelV2,
  readKnowledgeSnapshotV2,
  reconcileKnowledgeModelV2,
} from "../src/index.ts";
import type { KnowledgeEvidence } from "../src/index.ts";

import {
  analyzer,
  assertion,
  code,
  components,
  declared,
  editor,
  initial,
  manual,
  note,
  observed,
  path,
  source,
  subject,
  system,
} from "./knowledge-evidence-fixture.ts";

function serialized(value: unknown): unknown {
  return JSON.parse(JSON.stringify(value));
}

await test("доказательства кода и заметки читаются вместе с конфликтующими значениями", () => {
  const record = createKnowledgeModelV2(initial);
  const model = readKnowledgeModelV2(system, serialized(record));
  assert.deepEqual(model.facts.map(({ key, value, conflicting }) => [key, value, conflicting]), [
    ["code", "/payments", true],
    ["editor", "/payments", true],
    ["note", "/charge", true],
  ]);
  for (const fact of initial.facts) {
    assert.deepEqual(model.facts.find(({ key }) => key === fact.key)?.evidence, fact.evidence);
  }
  const upgraded = assertion(code, { kind: "observed", analyzer: { ...analyzer, version: "2" } }, "/payments", {
    path,
    range: { startLine: 2, endLine: 4 },
  });
  const changed = readKnowledgeModelV2(system, createKnowledgeModelV2({ ...initial, facts: [upgraded] }));
  assert.equal(changed.facts[0]?.id, model.facts[0]?.id);
  assert.notEqual(changed.facts[0]?.versionId, model.facts[0]?.versionId);
});

await test("отзыв источника сохраняет его доказательство, а переиндексация сохраняет ручную правку", () => {
  const original = createKnowledgeModelV2(initial);
  const before = readKnowledgeModelV2(system, original);
  const snapshot = createKnowledgeSnapshotV2(system, original, before.facts.map(({ id }) => id));
  const currentCode = source("code", "b");
  const currentEditor = source("editor", "c");
  const updated = assertion(currentCode, { kind: "observed", analyzer }, "/payments", { path });
  const batch = { system, sources: [currentCode, currentEditor], components, facts: [updated] };

  const next = reconcileKnowledgeModelV2(system, serialized(original), batch);
  const model = readKnowledgeModelV2(system, serialized(next));
  assert.equal(model.sources.find(({ key }) => key === note.key)?.status, "withdrawn");
  assert.deepEqual(model.facts.map(({ key, evidence, conflicting }) => [key, evidence?.status, conflicting]), [
    ["code", "active", false],
    ["editor", "active", false],
    ["note", "withdrawn", false],
  ]);
  assert.deepEqual(model.facts.find(({ key }) => key === editor.key)?.evidence, manual.evidence);
  assert.deepEqual(model.facts.find(({ key }) => key === note.key)?.evidence, {
    ...declared.evidence,
    status: "withdrawn",
  });
  assert.deepEqual(reconcileKnowledgeModelV2(system, next, batch), next);
  const reordered = { ...batch, sources: batch.sources.toReversed() };
  assert.deepEqual(reconcileKnowledgeModelV2(system, original, reordered), next);
  assert.deepEqual(readKnowledgeSnapshotV2(system, serialized(original), serialized(snapshot)), snapshot);

  const withoutObservation = reconcileKnowledgeModelV2(system, next, { ...batch, facts: [] });
  assert.equal(readKnowledgeModelV2(system, withoutObservation).facts[0]?.evidence?.status, "superseded");
  const collision = { ...updated, key: manual.key };
  assert.throws(() => reconcileKnowledgeModelV2(system, original, { ...batch, facts: [collision] }), {
    code: "invalid-input",
  });
});

await test("вывод хранит версию правила и ссылается на исходные утверждения", () => {
  const refs = [declared, observed].map(({ subject: component, key }) => ({ subject: component, key }));
  const rule = { id: "consistency", version: "1" };
  const inferred = {
    ...assertion(code, { kind: "inferred", rule, inputs: refs }, "drift", { path }),
    key: "drift",
  };
  const record = createKnowledgeModelV2({ ...initial, facts: [...initial.facts, inferred] });
  const model = readKnowledgeModelV2(system, serialized(record));
  assert.deepEqual(model.facts.find(({ key }) => key === inferred.key)?.evidence?.method, {
    kind: "inferred",
    rule: { id: "consistency", version: "1" },
    inputs: refs.toReversed(),
  });
  const changed = createKnowledgeModelV2({
    ...initial,
    facts: [inferred, observed, { ...declared, value: "/other" }],
  });
  const after = readKnowledgeModelV2(system, changed);
  const inferredVersion = model.facts.find(({ key }) => key === inferred.key)?.versionId;
  assert.notEqual(after.facts.find(({ key }) => key === inferred.key)?.versionId, inferredVersion);
  const { method } = inferred.evidence;
  assert.equal(method.kind, "inferred");
  const [first] = refs;
  assert.ok(first);
  for (const inputs of [[], [first, first], [{ subject, key: "missing" }], [{ subject, key: inferred.key }]]) {
    const invalid = { ...inferred, evidence: { ...inferred.evidence, method: { ...method, inputs } } };
    assert.throws(() => createKnowledgeModelV2({ ...initial, facts: [...initial.facts, invalid] }), {
      code: "invalid-input",
    });
  }
});

await test("схема отклоняет неверные доказательства и сверку между системами", () => {
  const invalidEvidence: KnowledgeEvidence[] = [
    { ...observed.evidence, revision: { ...code.revision, sha: "b".repeat(40) } },
    { ...observed.evidence, resource: note.resource },
    { ...observed.evidence, locator: { path: "../payment.ts" } },
    { ...observed.evidence, locator: { path, range: { startLine: 4, endLine: 2 } } },
    { ...observed.evidence, method: { kind: "observed", analyzer: { ...analyzer, version: "" } } },
    manual.evidence,
  ];
  for (const evidence of invalidEvidence) {
    assert.throws(() => createKnowledgeModelV2({ ...initial, facts: [{ ...observed, evidence }] }), {
      code: "invalid-input",
    });
  }
  const method = { kind: "manual", author: "" } as const;
  const anonymous = { ...manual, evidence: { ...manual.evidence, method } };
  assert.throws(() => createKnowledgeModelV2({ ...initial, facts: [anonymous] }), { code: "invalid-input" });
  const record = createKnowledgeModelV2(initial);
  const foreign = { ...system, systemId: "foreign" };
  assert.throws(() => reconcileKnowledgeModelV2(system, record, { ...initial, system: foreign }), {
    code: "not-found",
  });
  assert.throws(() => reconcileKnowledgeModelV2(foreign, record, initial), { code: "not-found" });
  const tampered = { ...observed, evidence: { ...observed.evidence, status: "withdrawn" } };
  const data = { ...record.data, facts: [tampered] };
  assert.throws(() => readKnowledgeModelV2(system, { ...record, data }), { code: "invalid-input" });
});
