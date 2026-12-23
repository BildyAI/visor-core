import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { test } from "node:test";

import { openVisor } from "../src/index.ts";

import { repository, scope, vaultFixture } from "./fixture.ts";

await test("Постоянная потеря подписки не вызывает непрерывную индексацию", (t) => {
  const { root, write, open } = vaultFixture(t);
  write("note.md", "first");
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  const mock = t.mock.method(fs, "watch", () => {
    const handle = new EventEmitter();
    setTimeout(() => handle.emit("error", new Error("EMFILE")), 1);

    return Object.assign(handle, { close: () => handle.removeAllListeners() });
  });
  syncBuiltinESMExports();
  t.after(() => {
    mock.mock.restore();
    syncBuiltinESMExports();
  });
  const visor = openVisor(":memory:", {
    vaultDiscovery: { allowedRoots: [root] },
    vaultWatch: { debounceMs: 5, reconcileMs: 100 },
  });
  t.after(() => visor.close());
  const source = { root, repository, ref: "local" };
  const updates: string[] = [];
  visor.watchVault(scope, source, { onIndex: (result) => updates.push(result.modelId) });
  for (let ms = 0; ms < 90; ms += 1) {
    t.mock.timers.tick(1);
  }
  assert.ok(mock.mock.callCount() <= 2);
  assert.deepEqual(updates, []);
  write("note.md", "second version");
  t.mock.timers.tick(20);
  assert.deepEqual(updates, [open().indexDirectory(scope, source).modelId]);
});
