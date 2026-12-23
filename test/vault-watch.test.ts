import assert from "node:assert/strict";
import { EventEmitter, once } from "node:events";
import { renameSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { openVisor } from "../src/index.ts";

import { repository, scope, vaultFixture } from "./fixture.ts";

function updates() {
  const emitter = new EventEmitter();

  return {
    listener: { onIndex: () => emitter.emit("index"), onError: (error: Error) => emitter.emit("error", error) },
    next: () => once(emitter, "index", { signal: AbortSignal.timeout(5000) }),
  };
}

await test("Атомарная запись, перенос и правка .gitignore дают результат пересборки", async (t) => {
  const { root, write, open } = vaultFixture(t);
  write("notes/a.md", "[[b]]");
  write("notes/b.md", "old");
  write("notes/c.md", "third");
  write("extra.md", "extra");
  const source = { root, repository, ref: "local" };
  const visor = openVisor(":memory:", {
    vaultDiscovery: { allowedRoots: [root] },
    vaultWatch: { debounceMs: 30, reconcileMs: 300 },
  });
  t.after(() => visor.close());
  let latest = open().indexDirectory(scope, source);
  const changed = updates();
  const session = visor.watchVault(scope, source, {
    ...changed.listener,
    onIndex(result) {
      latest = result;
      changed.listener.onIndex();
    },
  });
  assert.deepEqual(session.initial, latest);
  const update = changed.next();
  write("notes/.b.tmp", "new");
  renameSync(join(root, "notes/.b.tmp"), join(root, "notes/b.md"));
  renameSync(join(root, "notes/a.md"), join(root, "notes/renamed-a.md"));
  renameSync(join(root, "notes/c.md"), join(root, "notes/renamed-c.md"));
  renameSync(join(root, "notes"), join(root, "moved"));
  write(".gitignore", "extra.md\n");
  await update;
  assert.deepEqual(latest, open().indexDirectory(scope, source));
  assert.deepEqual(latest.selection.paths, ["moved/b.md", "moved/renamed-a.md", "moved/renamed-c.md"]);
  const links = visor.links(scope, { revision: latest.revision, path: "moved/renamed-a.md" });
  assert.equal(links.outgoing[0]?.to, "moved/b.md");

  const next = changed.next();
  write("moved/b.md", "newer");
  await next;
  assert.deepEqual(latest, open().indexDirectory(scope, source));
});
