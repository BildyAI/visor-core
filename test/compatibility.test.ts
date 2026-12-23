import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";

import { openVisor } from "../src/index.ts";

import { storePath, revision, scope, selection, snapshot } from "./fixture.ts";
import { commits, events, record } from "./history.ts";

// Получены на исходной версии v1 при тех же файлах и времени.
const modelId = "795d74347e5201a0737d4a5785f3b77fcb368c8c59d8c65f22b3afeb435ef601";
const contextId = "1ba677bf43ddeac9c3844151494048cf14f88e6700777ef8cf113f053573a5a0";
const generatedAt = "2026-01-01T00:00:00.000Z";

await test("При фиксированном времени модель и контекст сохраняют идентификаторы v1", (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse(generatedAt) });
  const filename = storePath(t);
  const visor = openVisor(filename);
  try {
    assert.deepEqual(visor.index(scope, snapshot), { modelId });
    const input = selection(visor);
    assert.equal(visor.getContext(scope, input).contextId, contextId);
    assert.equal(visor.getContext(scope, input).contextId, contextId);
  } finally {
    visor.close();
  }

  assert.equal(commits(filename, "contexts").length, 1);
  const rows = events(filename);
  assert.equal(rows.length, 4);
  assert.ok(rows.every((row) => row.get("time") === generatedAt));
  assert.equal(new Set(rows.map((row) => row.get("requestId"))).size, rows.length);
  const reopened = openVisor(filename);
  try {
    const context = reopened.readContext(scope, { revision, contextId });
    assert.equal(context.generatedAt, generatedAt);
    assert.equal(context.modelId, modelId);
  } finally {
    reopened.close();
  }
});

await test("Импорт модели v1 сохраняет тело и ID и восстанавливает индекс для ребра с полями to, from", (t) => {
  const parent = dirname(storePath(t));
  const source = join(parent, "legacy.sqlite");
  const owner = JSON.stringify([scope.workspaceId, scope.projectId, revision.repository]);
  const from = "cart.ts";
  const to = "price.ts";
  const body = JSON.stringify({
    revision,
    fingerprint: "legacy",
    modules: [from, to].map((id) => ({ id, name: id, paths: [id] })),
    dependencies: [{ to, from }],
    tests: [],
    notes: [],
  });
  const id = createHash("sha256").update(JSON.stringify([owner, body])).digest("hex");
  execFileSync(process.execPath, ["--input-type=module", "--eval", `
    import { DatabaseSync } from "node:sqlite";
    const [source, ...row] = process.argv.slice(1);
    const database = new DatabaseSync(source);
    database.exec(\`
      CREATE TABLE visor_models (owner TEXT, revision TEXT, id TEXT, body TEXT);
      CREATE TABLE visor_contexts (owner TEXT, id TEXT, body TEXT);
      CREATE TABLE visor_audit (time TEXT, subject TEXT, owner TEXT, method TEXT, request TEXT, outcome TEXT);
    \`);
    database.prepare("INSERT INTO visor_models VALUES (?, ?, ?, ?)").run(...row);
    database.close();
  `, source, owner, JSON.stringify(revision), id, body]);
  const output = execFileSync(process.execPath, ["tools/import-v1.mjs", source, parent, scope.subjectId], {
    encoding: "utf8",
  });
  const state = output.trim().split("\n").at(-1);
  assert.ok(state);
  const stored: unknown = JSON.parse(readFileSync(record(state, "models"), "utf8"));
  assert.partialDeepStrictEqual(stored, { id, body });
  assert.equal(existsSync(join(state, "cache")), false);
  const visor = openVisor(state);
  t.after(() => visor.close());
  assert.equal(visor.findModules(scope, { revision, query: "cart" }).modelId, id);
  assert.deepEqual(visor.links(scope, { revision, path: from }).outgoing, [{ from, to, kind: "import" }]);
  assert.equal(existsSync(join(state, "cache")), true);
});
