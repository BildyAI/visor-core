import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import fs, { writeFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { join } from "node:path";
import { test } from "node:test";
import { promisify } from "node:util";

import { openVisor } from "../src/index.ts";

import { storePath, indexed, revision, scope, selection, snapshot } from "./fixture.ts";
import { commits, events, record } from "./history.ts";

const run = promisify(execFile);

await test("Новый процесс восстанавливает точную модель и контекст без повторной индексации", async (t) => {
  const filename = storePath(t);
  const visor = openVisor(filename);
  let expected;
  try {
    visor.index(scope, snapshot);
    const context = visor.getContext(scope, selection(visor));
    expected = { modules: visor.findModules(scope, { revision, query: "" }), context };
    visor.index(scope, { revision: { ...revision, sha: "2".repeat(40) }, files: [] });
  } finally {
    visor.close();
  }
  const { stdout } = await run(process.execPath, ["test/reopen.ts", filename, expected.context.contextId]);
  assert.deepEqual(JSON.parse(stdout), expected);
});

await test("Конкурентные загрузки сходятся к одной модели, конфликт содержимого не меняет данные", async (t) => {
  const filename = storePath(t);
  const [first, second] = await Promise.all([
    run(process.execPath, ["test/reopen.ts", filename]),
    run(process.execPath, ["test/reopen.ts", filename]),
  ]);
  assert.equal(first.stdout, second.stdout);
  const visor = openVisor(filename);
  try {
    const repeated = visor.index(scope, { revision, files: [...snapshot.files].reverse() });
    assert.deepEqual(repeated, JSON.parse(first.stdout));
    assert.throws(() => visor.index(scope, { revision, files: [] }), { code: "stale-revision" });
    assert.equal(selection(visor).modelId, repeated.modelId);
  } finally {
    visor.close();
  }
});

await test("Повреждённые записи отклоняются, чтение контекста независимо от текущей модели", (t) => {
  const filename = storePath(t);
  const visor = indexed(t, filename);
  const context = visor.getContext(scope, selection(visor));
  const read = () => visor.readContext(scope, { revision, contextId: context.contextId });
  writeFileSync(record(filename, "models"), "{}");
  assert.throws(() => selection(visor), { code: "temporarily-unavailable" });
  assert.deepEqual(read(), context);
  writeFileSync(record(filename, "contexts"), "{}");
  assert.throws(read, { code: "temporarily-unavailable" });
});

await test("Аудит фиксирует отказ и успех без текста поиска и содержимого файлов", (t) => {
  const filename = storePath(t);
  const visor = indexed(t, filename);
  const command = {
    version: 1,
    requestId: "r1",
    method: "visor.findModules",
    input: { revision, query: "важный текст" },
  };
  visor.request(scope, command);
  visor.request({ ...scope, grants: [] }, { ...command, requestId: "r2" });
  visor.request(scope, { ...command, requestId: "r3", version: 2 });
  const rows = events(filename);
  assert.deepEqual(rows.map((row) => row.get("outcome")).sort(), ["forbidden", "ok", "ok"]);
  const denied = rows.find((row) => row.get("requestId") === "r2");
  assert.equal(denied?.get("method"), "visor.findModules");
  assert.equal(denied?.get("subject"), scope.subjectId);
  assert.doesNotMatch(JSON.stringify(rows.map((row) => Object.fromEntries(row))), /важный текст|throw Error/u);
});

await test("Сбой записи аудита откатывает сохранение модели и контекста", (t) => {
  const filename = storePath(t);
  const visor = indexed(t, filename);
  const input = selection(visor);
  const original = fs.writeFileSync;
  const reject: typeof original = (file, data, options) => {
    if (String(file).endsWith("audit.json") && typeof data === "string" && data.includes("\"outcome\":\"ok\"")) {
      throw new Error("Отказ аудита");
    }
    original(file, data, options);
  };
  const fault = t.mock.method(fs, "writeFileSync", reject);
  syncBuiltinESMExports();
  try {
    const next = { ...snapshot, revision: { ...revision, ref: "dev" } };
    assert.throws(() => visor.index(scope, next), { code: "temporarily-unavailable" });
    assert.equal(commits(filename, "models").length, 1);
    assert.equal(fs.readdirSync(join(filename, "cache")).length, 1);
    assert.throws(() => visor.getContext(scope, input), { code: "temporarily-unavailable" });
    const projection = { revision, modelId: input.modelId, systemId: "system" };
    assert.throws(() => visor.projectKnowledgeModelV2(scope, projection), { code: "temporarily-unavailable" });
    const failures = events(filename).filter((row) => row.get("outcome") === "temporarily-unavailable");
    assert.deepEqual(failures.map((row) => row.get("method")).sort(), [
      "index",
      "projectKnowledgeModelV2",
      "visor.getContext",
    ]);
    assert.equal(commits(filename, "contexts").length, 0);
  } finally {
    fault.mock.restore();
    syncBuiltinESMExports();
  }
  visor.getContext(scope, input);
  assert.equal(commits(filename, "contexts").length, 1);
});
