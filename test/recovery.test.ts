import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { promisify } from "node:util";

import { openVisor } from "../src/index.ts";

import { indexed, repository, revision, scope, selection, snapshot, storePath } from "./fixture.ts";
import { commits, events, record } from "./history.ts";

await test("Физическое удаление кэша и Vault оставляет историю, поиск и граф воспроизводимыми", (t) => {
  const state = storePath(t);
  const root = join(dirname(state), "vault");
  mkdirSync(root);
  writeFileSync(join(root, "a.md"), "---\nid: test\n---\n[[main.ts]]");
  writeFileSync(join(root, "main.ts"), "throw Error()");
  const first = openVisor(state);
  const result = first.indexVault(scope, { root, repository, ref: "work", paths: ["a.md", "main.ts"] });
  const input = { revision: result.revision, query: "test" };
  const expected = first.findNotes(scope, input);
  const graph = first.links(scope, { revision: result.revision, path: "main.ts" });
  const context = first.getContext(scope, { ...result, moduleIds: ["main.ts"], include: ["architecture"] });
  first.close();
  const cache = join(state, "cache");
  const [name] = readdirSync(cache);
  assert.ok(name);
  const file = join(cache, name);
  const original = readFileSync(file, "utf8");
  rmSync(cache, { recursive: true });
  rmSync(root, { recursive: true });
  const second = openVisor(state);
  const read = { revision: result.revision, contextId: context.contextId };
  assert.deepEqual(second.readContext(scope, read), context);
  assert.equal(existsSync(cache), false);
  assert.deepEqual(second.findNotes(scope, input), expected);
  assert.deepEqual(second.links(scope, { revision: result.revision, path: "main.ts" }), graph);
  assert.equal(readFileSync(file, "utf8"), original);
  second.close();
  writeFileSync(file, original.replace("\"version\":1", "\"version\":2"));
  const third = openVisor(state);
  t.after(() => third.close());
  assert.deepEqual(third.findNotes(scope, input), expected);
  assert.equal(readFileSync(file, "utf8"), original);
  assert.equal(commits(state, "models").length, 1);
  assert.equal(commits(state, "contexts").length, 1);
  assert.equal(events(state).length, 8);
});

await test("Незавершённая публикация игнорируется, порча подтверждения останавливает выдачу", (t) => {
  const state = storePath(t);
  const visor = indexed(t, state);
  const path = record(state, "models");
  assert.equal(statSync(path).mode % 512, 0o600);
  const pending = join(dirname(dirname(path)), ".pending-crash");
  renameSync(dirname(path), pending);
  assert.throws(() => selection(visor), { code: "not-found" });
  visor.index(scope, snapshot);
  selection(visor);
  writeFileSync(join(dirname(path), "audit.json"), "{}");
  assert.throws(() => selection(visor), { code: "temporarily-unavailable" });
  assert.throws(() => visor.index(scope, snapshot), { code: "temporarily-unavailable" });
});

await test("Симлинк кэша не даёт записи наружу, история не принимает подмену каталога", (t) => {
  const state = storePath(t);
  const visor = indexed(t, state);
  const cache = join(state, "cache");
  const outside = join(dirname(state), "outside");
  mkdirSync(outside, { mode: 0o700 });
  rmSync(cache, { recursive: true });
  symlinkSync(outside, cache);
  assert.ok(selection(visor).modelId);
  assert.deepEqual(readdirSync(outside), []);
  const history = join(state, "history");
  renameSync(history, join(state, "backup"));
  assert.throws(() => openVisor(state));
  symlinkSync(outside, history);
  assert.throws(() => selection(visor), { code: "temporarily-unavailable" });
  assert.deepEqual(readdirSync(outside), []);
});

await test("Файл старого формата остаётся побайтно неизменным", (t) => {
  const path = storePath(t);
  const bytes = Buffer.from("SQLite format 3\0пример");
  writeFileSync(path, bytes);
  assert.throws(() => openVisor(path), /SQLite/u);
  assert.deepEqual(readFileSync(path), bytes);
});

await test("Гонка разных отпечатков закрепляет один результат даже без кэша", async (t) => {
  const state = storePath(t);
  const run = promisify(execFile);
  const results = await Promise.allSettled([
    run(process.execPath, ["test/reopen.ts", state]),
    run(process.execPath, ["test/reopen.ts", state, "empty"]),
  ]);
  assert.equal(results.filter(({ status }) => status === "fulfilled").length, 1);
  assert.equal(commits(state, "models").length, 1);
  assert.deepEqual(events(state).map((event) => event.get("outcome")).sort(), ["ok", "stale-revision"]);
  rmSync(join(state, "cache"), { recursive: true });
  const visor = openVisor(state);
  t.after(() => visor.close());
  const other = results[0]?.status === "fulfilled" ? { revision, files: [] } : snapshot;
  assert.throws(() => visor.index(scope, other), { code: "stale-revision" });
});
