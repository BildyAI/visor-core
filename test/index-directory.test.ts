import assert from "node:assert/strict";
import fs, { rmSync } from "node:fs";
import type { Mode, OpenMode, PathLike } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { join } from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";

import { openVisor, VaultDiscoveryLimitError } from "../src/index.ts";

import { repository, scope, storePath, vaultFixture } from "./fixture.ts";
import { commits, events } from "./history.ts";

function audit(state: string) {
  return events(state).map((entry) => [entry.get("method"), entry.get("outcome")]);
}

await test("Индексация папки даёт ту же модель, что независимая загрузка путей в другом порядке", (t) => {
  const state = storePath(t);
  const { root, write, open } = vaultFixture(t);
  const note = "[[main.ts]]";
  const code = "export const value = 1";
  write("notes/a.md", note);
  write("main.ts", code);
  write("ignored.md", "\0");
  write("notes/private.md", "\0");
  write("token.md", "\0");
  write(".gitignore", "ignored.md\n");
  const input = { root, repository, ref: "main" };
  const visor = open({ excludePaths: ["notes/private.md"] }, state);
  const { selection, ...indexed } = visor.indexDirectory(scope, input);
  assert.deepEqual(selection, {
    paths: ["main.ts", "notes/a.md"],
    totalBytes: Buffer.byteLength(note + code),
    visitedEntries: 7,
  });
  assert.ok(Object.isFrozen(selection.paths));
  assert.deepEqual(audit(state), [["indexDirectory", "ok"]]);
  const manual = open();
  assert.deepEqual(manual.indexVault(scope, { ...input, paths: ["notes/a.md", "main.ts"] }), indexed);
  assert.deepEqual(visor.indexDirectory(scope, input), { ...indexed, selection });
  assert.deepEqual(audit(state), [["indexDirectory", "ok"], ["indexDirectory", "ok"]]);
  assert.equal(commits(state, "models").length, 1);
  visor.close();
  const reader = openVisor(state);
  t.after(() => reader.close());
  const query = { revision: indexed.revision, query: "" };
  assert.deepEqual(reader.findNotes(scope, query).map(({ path }) => path), ["notes/a.md"]);
  assert.deepEqual(reader.findModules(scope, query).modules.map(({ id }) => id), ["main.ts"]);
});

await test("Права проверяются до обхода, а пустой или запрещённый корень не создаёт модель", (t) => {
  const state = storePath(t);
  const { root, write, open } = vaultFixture(t);
  const visor = open({ limits: { maxEntries: 0 } }, state);
  const input = { root, repository, ref: "main" };
  assert.throws(() => visor.indexDirectory(scope, input), { code: "invalid-input" });
  assert.deepEqual(visor.selectVaultPaths(root), []);
  write("note.md");
  assert.throws(() => visor.indexDirectory({ ...scope, grants: [] }, input), { code: "forbidden" });
  assert.throws(() => visor.indexDirectory(scope, input), {
    name: VaultDiscoveryLimitError.name,
    limit: "maxEntries",
    maximum: 0,
  });
  assert.throws(() => visor.indexDirectory(scope, { ...input, root: state }), { code: "invalid-input" });
  assert.deepEqual(commits(state, "models"), []);
  assert.deepEqual(audit(state).sort(), [
    ["indexDirectory", "forbidden"],
    ["indexDirectory", "invalid-input"],
    ["indexDirectory", "invalid-input"],
    ["indexDirectory", "invalid-input"],
  ]);
  const response = visor.request(scope, { version: 1, requestId: "local", method: "indexDirectory", input });
  assert.equal(!response.ok && response.error.code, "unsupported-capability");
});

function duringRead(t: TestContext, filename: string, mutate: () => void) {
  const open = fs.openSync;
  const hook = t.mock.method(fs, "openSync", (path: PathLike, flags: OpenMode, mode?: Mode) => {
    if (path === filename) {
      hook.mock.restore();
      syncBuiltinESMExports();
      mutate();
    }

    return open(path, flags, mode);
  });
  syncBuiltinESMExports();
  t.after(() => {
    hook.mock.restore();
    syncBuiltinESMExports();
  });
}

const changes: Record<string, (vault: ReturnType<typeof vaultFixture>) => void> = {
  добавление: ({ write }) => write("notes/new.md", "n"),
  удаление: ({ root }) => rmSync(join(root, "notes/a.md")),
  "правка .gitignore": ({ write }) => write(".gitignore", "# b\n"),
  "правка текста": ({ write }) => write("notes/a.md", "b"),
  "превышение лимита": ({ write }) => write("notes/a.md", "longer"),
};

await Promise.all(Object.entries(changes).map(([change, mutate]) =>
  test(`Изменение дерева между чтениями отменяет фиксацию: ${change}`, (t) => {
    const state = storePath(t);
    const vault = vaultFixture(t);
    const { root, write, open } = vault;
    const visor = open({ limits: { maxFileBytes: 4 } }, state);
    write(".gitignore", "# a\n");
    write("notes/a.md", "a");
    write("z.md", "z");
    const input = { root, repository, ref: "main" };
    duringRead(t, join(root, "z.md"), () => mutate(vault));
    const limited = change === "превышение лимита";
    const code = limited ? "invalid-input" : "stale-revision";
    assert.throws(() => visor.indexDirectory(scope, input), limited ? { code, limit: "maxFileBytes" } : { code });
    assert.deepEqual(commits(state, "models"), []);
    assert.deepEqual(audit(state), [["indexDirectory", code]]);
    write("notes/a.md", "ok");
    assert.ok(visor.indexDirectory(scope, input).modelId);
  })));
