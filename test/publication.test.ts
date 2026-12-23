import assert from "node:assert/strict";
import fs, { fstatSync, statSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { join } from "node:path";
import { test } from "node:test";

import { openVisor } from "../src/index.ts";

import { indexed, revision, scope, selection, snapshot, storePath } from "./fixture.ts";
import { commits } from "./history.ts";

await Promise.all(["models", "contexts"].map((kind) =>
  test(`Читатель подтверждает видимую запись ${kind}, пока издатель ещё не синхронизировал каталог`, (t) => {
    t.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-01-01T00:00:00.000Z") });
    const state = storePath(t);
    const writer = openVisor(state);
    const reader = openVisor(state);
    t.after(() => {
      writer.close();
      reader.close();
    });
    const folder = join(state, "history", kind);
    const inode = statSync(folder).ino;
    const input = kind === "contexts" ? selection(indexed(t, state)) : undefined;
    const search = { revision, query: "cart" };
    const rename = fs.renameSync;
    const sync = fs.fsyncSync;
    let fail = false;
    let verified = false;
    const fault = t.mock.method(fs, "fsyncSync", (fd: number) => {
      if (fail && fstatSync(fd).ino === inode) {
        throw new Error("Нет подтверждения диска");
      }
      sync(fd);
    });
    const pause = t.mock.method(fs, "renameSync", (source: string, target: string) => {
      rename(source, target);
      if (join(target, "..") === folder) {
        const reuse = () => input ? reader.getContext(scope, input) : reader.findModules(scope, search);
        fail = true;
        try {
          assert.throws(reuse, { code: "temporarily-unavailable" });
        } finally {
          fail = false;
        }
        assert.ok(reuse().modelId);
        verified = true;
      }
    });
    syncBuiltinESMExports();
    try {
      assert.ok((input ? writer.getContext(scope, input) : writer.index(scope, snapshot)).modelId);
      assert.equal(verified, true);
      assert.equal(commits(state, kind).length, 1);
    } finally {
      fault.mock.restore();
      pause.mock.restore();
      syncBuiltinESMExports();
    }
  })));
