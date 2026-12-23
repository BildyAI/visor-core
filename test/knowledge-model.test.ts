import assert from "node:assert/strict";
import { test } from "node:test";

import {
  createKnowledgeModelV2,
  createKnowledgeSnapshotV2,
  readKnowledgeModelV2,
  readKnowledgeSnapshotV2,
} from "../src/index.ts";
import type { KnowledgeModelInput } from "../src/index.ts";

const system = { workspaceId: "shop", projectId: "store", systemId: "payments" };
const checkout = { sourceKey: "checkout", componentKey: "payment" };
const billing = { sourceKey: "billing", componentKey: "payment" };
const path = "src/payment.ts";
const input: KnowledgeModelInput = {
  system,
  sources: ["checkout", "billing"].map((key) => ({
    key,
    resource: { provider: "git", instance: "https://git.example", id: key, path: `shop/${key}` },
    revision: { kind: "git", sha: (key === "checkout" ? "a" : "b").repeat(40) },
  })),
  components: [
    { ...checkout, kind: "module", path },
    { ...billing, kind: "api-operation", path },
  ],
  facts: [
    {
      key: "calls",
      subject: checkout,
      target: billing,
      origin: { kind: "observed", sourceKey: "checkout" },
      value: { method: "POST", route: "/payments" },
    },
  ],
};

const roundTrip = (value: unknown): unknown => JSON.parse(JSON.stringify(value));

function reordered(): KnowledgeModelInput {
  return {
    ...input,
    sources: input.sources.toReversed(),
    components: input.components.toReversed(),
    facts: input.facts.map((fact) => ({ ...fact, value: { route: "/payments", method: "POST" } })),
  };
}

await test("v2 сохраняет ID при повторном чтении и различает одинаковые пути разных источников", () => {
  const record = createKnowledgeModelV2(input);
  const model = readKnowledgeModelV2(system, record);
  assert.deepEqual(readKnowledgeModelV2(system, roundTrip(record)), model);
  assert.equal(model.versionId, "06b8f90389109dd7a56c3d113c00f3a3d85b07da0eb86604aa2b102935dabd87");
  assert.equal(JSON.stringify(createKnowledgeModelV2(reordered())), JSON.stringify(record));

  const [target, subject] = model.components;
  assert.ok(subject && target);
  assert.equal(subject.path, target.path);
  assert.notEqual(subject.id, target.id);
  assert.notEqual(subject.sourceId, target.sourceId);
  assert.deepEqual([model.facts[0]?.subjectId, model.facts[0]?.targetId], [subject.id, target.id]);

  const withTwoFacts = createKnowledgeModelV2({
    ...input,
    facts: input.facts.flatMap((fact) => [fact, { ...fact, key: "description", target: null }]),
  });
  const ids = readKnowledgeModelV2(system, withTwoFacts).facts.map(({ id }) => id);
  assert.deepEqual(
    createKnowledgeSnapshotV2(system, withTwoFacts, ids),
    createKnowledgeSnapshotV2(system, withTwoFacts, ids.toReversed()),
  );
});

await test("новая ревизия и переименование сохраняют идентичность и меняют затронутые версии", () => {
  const record = createKnowledgeModelV2(input);
  const before = readKnowledgeModelV2(system, record);
  const next = createKnowledgeModelV2({
    ...input,
    sources: input.sources.map((source) => source.key === "billing"
      ? { ...source, revision: { kind: "git", sha: "c".repeat(40) } }
      : source),
    components: input.components.map((component) => component.sourceKey === "billing"
      ? { ...component, path: "src/payments.ts" }
      : component),
  });
  const after = readKnowledgeModelV2(system, next);
  assert.deepEqual(after.sources.map(({ id }) => id), before.sources.map(({ id }) => id));
  assert.deepEqual(after.components.map(({ id }) => id), before.components.map(({ id }) => id));
  assert.equal(after.facts[0]?.id, before.facts[0]?.id);
  assert.notEqual(after.versionId, before.versionId);
  assert.notEqual(after.sources[0]?.versionId, before.sources[0]?.versionId);
  assert.notEqual(after.components[0]?.versionId, before.components[0]?.versionId);
  assert.equal(after.components[1]?.versionId, before.components[1]?.versionId);
  assert.notEqual(after.facts[0]?.versionId, before.facts[0]?.versionId);

  const snapshot = createKnowledgeSnapshotV2(system, record, before.facts.map(({ id }) => id));
  assert.equal(snapshot.snapshotId, "f33eb069e99501f021a5cb7239b396cc3f55df42bfb9ecd60bf584557378154b");
  assert.deepEqual(readKnowledgeSnapshotV2(system, record, roundTrip(snapshot)), snapshot);
  assert.throws(() => readKnowledgeSnapshotV2(system, next, snapshot), { code: "invalid-input" });
});

await test("чтение отклоняет неизвестные версии, чужую область и подмену записей", () => {
  const record = createKnowledgeModelV2(input);
  const snapshot = createKnowledgeSnapshotV2(system, record, []);
  assert.throws(() => readKnowledgeModelV2(system, { ...record, schemaVersion: 3 }), { code: "unsupported-version" });
  assert.throws(() => readKnowledgeSnapshotV2(system, record, { ...snapshot, formatVersion: 2 }), {
    code: "unsupported-version",
  });
  for (const foreign of [
    { ...system, workspaceId: "other" },
    { ...system, projectId: "other" },
    { ...system, systemId: "other" },
  ]) {
    assert.throws(() => readKnowledgeModelV2(foreign, record), { code: "not-found" });
    assert.throws(() => readKnowledgeSnapshotV2(foreign, record, snapshot), { code: "not-found" });
    assert.notEqual(createKnowledgeModelV2({ ...input, system: foreign }).versionId, record.versionId);
  }
  assert.throws(() => readKnowledgeModelV2(system, { ...record, data: { ...record.data, facts: [] } }), {
    code: "invalid-input",
  });
  assert.throws(() => readKnowledgeSnapshotV2(system, record, { ...snapshot, snapshotId: "0".repeat(64) }), {
    code: "invalid-input",
  });
});

await test("ядро проверяет уникальность ключей и целостность ссылок", () => {
  const component = { ...checkout, kind: "module", path } as const;
  assert.throws(() => createKnowledgeModelV2({ ...input, components: [component, ...input.components] }), {
    code: "invalid-input",
  });
  assert.throws(() => createKnowledgeModelV2({ ...input, components: [component] }), { code: "invalid-input" });
  assert.throws(() => createKnowledgeModelV2({ ...input, sources: [] }), { code: "invalid-input" });
  assert.throws(() => createKnowledgeModelV2({ ...input, facts: [...input.facts, ...input.facts] }), {
    code: "invalid-input",
  });
  const record = createKnowledgeModelV2(input);
  const ids = readKnowledgeModelV2(system, record).facts.map(({ id }) => id);
  assert.throws(() => createKnowledgeSnapshotV2(system, record, [...ids, ...ids]), { code: "invalid-input" });
  assert.throws(() => createKnowledgeSnapshotV2(system, record, ["0".repeat(64)]), { code: "invalid-input" });
});
