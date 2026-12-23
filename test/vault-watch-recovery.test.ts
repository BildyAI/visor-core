import assert from "node:assert/strict";
import { EventEmitter, once } from "node:events";
import fs, { symlinkSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { join } from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { setTimeout as delay } from "node:timers/promises";

import { openVisor } from "../src/index.ts";

import { repository, scope, storePath, vaultFixture } from "./fixture.ts";
import { events } from "./history.ts";

function updates() {
  const emitter = new EventEmitter();

  return {
    listener: { onIndex: () => emitter.emit("index"), onError: (error: Error) => emitter.emit("error", error) },
    next: () => once(emitter, "index", { signal: AbortSignal.timeout(5000) }),
  };
}

function watchMock(t: TestContext) {
  const handles = new Map<string, EventEmitter>();
  const closed = new Set<EventEmitter>();
  const mock = t.mock.method(fs, "watch", (path: string, _options: unknown, listener: () => void) => {
    const watcher = new EventEmitter().on("change", listener);
    handles.set(path, watcher);

    return Object.assign(watcher, { close: () => closed.add(watcher) });
  });
  syncBuiltinESMExports();
  t.after(() => {
    mock.mock.restore();
    syncBuiltinESMExports();
  });

  return { handles, closed, mock };
}

await test("Наблюдение выключено по умолчанию, права и канонический корень проверяются до подписки", (t) => {
  const { mock } = watchMock(t);
  const { root, write, open } = vaultFixture(t);
  const alias = join(root, "alias");
  symlinkSync(root, alias);
  write("note.md");
  const source = { root, repository, ref: "local" };
  assert.throws(() => open().watchVault(scope, source), { code: "unsupported-capability" });
  const visor = openVisor(":memory:", { vaultDiscovery: { allowedRoots: [alias] }, vaultWatch: {} });
  t.after(() => visor.close());
  assert.throws(() => visor.watchVault({ ...scope, grants: [] }, source), { code: "forbidden" });
  assert.throws(() => visor.watchVault(scope, source), { code: "invalid-input" });
  assert.throws(() => visor.watchVault(scope, { ...source, root: alias }), { code: "invalid-input" });
  assert.equal(mock.mock.callCount(), 0);
});

await test("Пропуски и ошибки восстанавливаются, состояние и остановка не запускают индексацию", async (t) => {
  const { handles, closed } = watchMock(t);
  const { root, write, open } = vaultFixture(t);
  const state = storePath(t);
  write("notes/a.md", "first");
  write("node_modules/pkg/a.md");
  write(".git/objects/a.md");
  write("ignored/a.md");
  write(".gitignore", "ignored/\n");
  symlinkSync(join(root, "notes"), join(root, "alias"));
  const source = { root, repository, ref: "local" };
  const visor = openVisor(state, {
    vaultDiscovery: { allowedRoots: [root] },
    vaultWatch: { debounceMs: 15, reconcileMs: 70 },
  });
  t.after(() => visor.close());
  const changed = updates();
  let latest = open().indexDirectory(scope, source);
  const listener = {
    ...changed.listener,
    onIndex(result: typeof latest) {
      latest = result;
      changed.listener.onIndex();
    },
  };
  const session = visor.watchVault(scope, source, listener);
  assert.deepEqual([...handles.keys()], [root, join(root, "notes")]);
  assert.throws(() => visor.watchVault(scope, source), { code: "temporarily-unavailable" });
  const lost = changed.next();
  write("notes/a.md", "silent change");
  await lost;
  assert.deepEqual(latest, open().indexDirectory(scope, source));

  const old = handles.get(root);
  assert.ok(old);
  const recovered = changed.next();
  old.emit("error", new Error("watcher failed"));
  write("notes/a.md", "edit during watcher outage");
  const notes = handles.get(join(root, "notes"));
  assert.ok(notes);
  for (let i = 0; i < 20; i += 1) {
    notes.emit("change");
  }
  await recovered;
  assert.deepEqual(latest, open().indexDirectory(scope, source));
  assert.ok(closed.has(old));
  assert.notEqual(handles.get(root), old);
  await delay(160);
  assert.equal(events(state).length, 3);

  handles.get(root)?.emit("change");
  session.stop();
  assert.ok([...handles.values()].every((handle) => closed.has(handle)));
  write("notes/a.md", "after stop");
  await delay(100);
  assert.equal(events(state).length, 3);
  const resumed = visor.watchVault(scope, source, listener);
  assert.deepEqual(resumed.initial, open().indexDirectory(scope, source));
  const active = handles.get(root);
  session.stop();
  assert.ok(active && !closed.has(active));
  active.emit("change");
  visor.close();
  active.emit("change");
  write("notes/a.md", "after close");
  await delay(100);
  assert.equal(events(state).length, 4);
  assert.ok([...handles.values()].every((handle) => closed.has(handle)));
});
