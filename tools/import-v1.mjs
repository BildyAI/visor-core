import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { mkdtempSync, renameSync } from "node:fs";
import { join, resolve } from "node:path";
import process from "node:process";

import { modelSchema } from "../src/contract.ts";
import { build } from "../src/core/models.ts";
import { journal } from "../src/disk/commit.ts";
import { initialize, syncDirectory } from "../src/disk/files.ts";

import { readLegacy } from "./read-v1.mjs";

const digest = (text) => createHash("sha256").update(text).digest("hex");

function receipt({ id, body }) {
  const model = modelSchema.parse(JSON.parse(body));
  const knowledge = {
    notes: [],
    links: model.notes.map(({ path, moduleId }) => ({ from: path, to: moduleId, kind: "link" })),
    broken: [],
  };
  const indexHash = digest(JSON.stringify(build(id, model, knowledge)));

  return { id, body, analysis: "legacy-unknown", selection: "unknown", knowledge, indexHash };
}

function migrate(source, parent, subject) {
  const { models, contexts, events } = readLegacy(source);
  const root = mkdtempSync(join(resolve(parent), "visor-import-"));
  const staging = initialize(join(root, "pending"));
  const { publish, location, read } = journal(staging, digest);

  function save(owner, change) {
    const entry = {
      time: new Date().toISOString(),
      subject,
      owner,
      method: "import",
      requestId: randomUUID(),
      outcome: "ok",
    };
    assert.ok(publish(entry, change));
    const key = digest(JSON.stringify([owner, change.revision ?? change.record.id]));
    assert.deepEqual(read(location(change.kind, key), key, owner), change.record);
  }

  const revisions = new Map();
  for (const row of models) {
    const revision = JSON.parse(row.revision);
    revisions.set(JSON.stringify([row.owner, row.id]), row.revision);
    save(row.owner, { kind: "models", revision, record: receipt(row) });
  }
  for (const { owner, id, body } of contexts) {
    const { revision, modelId } = JSON.parse(body);
    assert.equal(revisions.get(JSON.stringify([owner, modelId])), JSON.stringify(revision));
    save(owner, { kind: "contexts", record: { id, body } });
  }
  for (const event of events) {
    assert.ok(publish(event));
  }
  const target = join(root, "state");
  renameSync(staging, target);
  syncDirectory(root);
  syncDirectory(resolve(parent));
  process.stdout.write(`Моделей: ${models.length}, Снимков: ${contexts.length}, Аудит: ${events.length}\n${target}\n`);
}

const [, , source, parent, subject] = process.argv;
if (!source || !parent || !subject?.trim() || process.argv.length !== 5) {
  process.stderr.write("Вызов: node tools/import-v1.mjs копия.sqlite родительский-каталог субъект\n");
  process.exitCode = 1;
} else {
  try {
    migrate(source, parent, subject);
  } catch {
    process.stderr.write("Перенос не подтверждён. Проверьте копию базы и права. Не используйте pending.\n");
    process.exitCode = 1;
  }
}
