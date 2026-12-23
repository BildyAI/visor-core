import assert from "node:assert/strict";
import fs, { fstatSync, readFileSync, readdirSync, rmSync, statSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { join } from "node:path";
import { test } from "node:test";

import { openVisor } from "../src/index.ts";

import { indexed, revision, scope, selection, snapshot, storePath } from "./fixture.ts";
import { commits, events, record } from "./history.ts";

await test("Инициализация повторно синхронизирует родителей до публикации маркера", (t) => {
  const base = storePath(t);
  const ancestor = join(base, "first");
  const parent = join(ancestor, "second");
  const state = join(parent, "state");
  const expected = [parent, ancestor, base];
  const synced: string[] = [];
  let interrupted = false;
  const sync = fs.fsyncSync;
  const fault = t.mock.method(fs, "fsyncSync", (fd: number) => {
    const inode = fstatSync(fd).ino;
    const path = expected.find((candidate) => statSync(candidate).ino === inode);
    if (path === base && !interrupted) {
      interrupted = true;
      throw new Error("Нет подтверждения родительского каталога");
    }
    sync(fd);
    if (path) {
      synced.push(path);
    }
  });
  syncBuiltinESMExports();
  try {
    assert.throws(() => openVisor(state), { message: "Нет подтверждения родительского каталога" });
    assert.equal(fs.existsSync(join(state, "format-v1")), false);
    assert.deepEqual(synced, [parent, ancestor]);
    synced.length = 0;
    openVisor(state).close();
    assert.deepEqual(synced.slice(0, expected.length), expected);
  } finally {
    fault.mock.restore();
    syncBuiltinESMExports();
  }
});

await test("Сбой после публикации оставляет одну видимую пару записи и аудита", (t) => {
  const state = storePath(t);
  const visor = openVisor(state);
  const sync = fs.fsyncSync;
  const fault = t.mock.method(fs, "fsyncSync", (fd: number) => {
    if (commits(state, "models").length > 0) {
      throw new Error("Нет подтверждения диска");
    }
    sync(fd);
  });
  syncBuiltinESMExports();
  try {
    assert.throws(() => visor.index(scope, snapshot), { code: "temporarily-unavailable" });
  } finally {
    fault.mock.restore();
    syncBuiltinESMExports();
    visor.close();
  }
  assert.deepEqual(events(state).map((entry) => entry.get("outcome")), ["ok"]);
  const next = indexed(t, state);
  assert.ok(selection(next).modelId);
  assert.equal(commits(state, "models").length, 1);
  assert.equal(readdirSync(join(state, "cache")).length, 1);
});

await test("Повторный поиск не читает заново тело модели, отзыв права сохраняет силу", (t) => {
  const state = storePath(t);
  const visor = indexed(t, state);
  const expected = selection(visor);
  const reads = t.mock.method(fs, "readFileSync");
  syncBuiltinESMExports();
  try {
    assert.deepEqual(selection(visor), expected);
    assert.deepEqual(visor.findNotes(scope, { revision, query: "cart" }), []);
    assert.throws(() => visor.findModules({ ...scope, grants: [] }, { revision, query: "" }), { code: "forbidden" });
    assert.equal(reads.mock.callCount(), 0);
  } finally {
    reads.mock.restore();
    syncBuiltinESMExports();
  }
});

await test("Потеря аудита снимка запрещает выдачу, даже если его тело цело", (t) => {
  const state = storePath(t);
  const visor = indexed(t, state);
  const { contextId } = visor.getContext(scope, selection(visor));
  const path = record(state, "contexts");
  const saved = readFileSync(path);
  rmSync(join(path, "..", "audit.json"));
  assert.throws(() => visor.readContext(scope, { revision, contextId }), { code: "temporarily-unavailable" });
  assert.deepEqual(readFileSync(path), saved);
});

await test("Закрытое хранилище не принимает вызовы и не меняет историю", (t) => {
  const state = storePath(t);
  const visor = indexed(t, state);
  visor.close();
  assert.throws(() => selection(visor), { code: "temporarily-unavailable" });
  assert.throws(() => visor.index(scope, snapshot), { code: "temporarily-unavailable" });
  assert.equal(events(state).length, 1);
});
