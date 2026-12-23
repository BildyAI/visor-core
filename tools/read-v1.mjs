import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { lstatSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";

import { z } from "zod";

import { contextSchema, modelSchema, scopeSchema } from "../src/contract.ts";

const ownerSchema = z.tuple([
  scopeSchema.shape.workspaceId,
  scopeSchema.shape.projectId,
  modelSchema.shape.revision.shape.repository,
]);
const audit = z.strictObject({
  time: z.iso.datetime(),
  subject: z.string().min(1),
  owner: z.string(),
  method: z.enum(["index", "visor.findModules", "visor.getContext", "visor.readContext"]),
  requestId: z.string().min(1),
  outcome: z.string().min(1),
});

function validateOwner(owner) {
  const parts = ownerSchema.parse(JSON.parse(owner));
  assert.equal(JSON.stringify(parts), owner);

  return parts[2];
}

function decode({ owner, body, id }, schema) {
  assert.equal(typeof body, "string");
  const hash = createHash("sha256").update(JSON.stringify([owner, body])).digest("hex");
  assert.equal(hash, id);
  const data = schema.parse(JSON.parse(body));
  assert.deepEqual(validateOwner(owner), data.revision.repository);

  return data;
}

export function readLegacy(source) {
  assert.ok(lstatSync(source).isFile());
  const db = new DatabaseSync(source, { readOnly: true });
  try {
    db.exec("PRAGMA trusted_schema=OFF; BEGIN");
    assert.equal(db.prepare("PRAGMA integrity_check").get().integrity_check, "ok");
    const models = db.prepare("SELECT owner, revision, id, body FROM visor_models ORDER BY rowid").all();
    const contexts = db.prepare("SELECT owner, id, body FROM visor_contexts ORDER BY rowid").all();
    const events = db.prepare(
      "SELECT time, subject, owner, method, request AS requestId, outcome FROM visor_audit ORDER BY rowid",
    ).all();
    for (const row of models) {
      const model = decode(row, modelSchema);
      assert.equal(JSON.stringify(model.revision), row.revision);
    }
    for (const row of contexts) {
      const snapshot = decode(row, contextSchema);
      for (const proof of snapshot.sources) {
        assert.deepEqual(proof.revision, snapshot.revision);
      }
    }
    for (const event of events) {
      audit.parse(event);
      validateOwner(event.owner);
    }

    return { models, contexts, events };
  } finally {
    db.close();
  }
}
