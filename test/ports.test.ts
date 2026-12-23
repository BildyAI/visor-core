import assert from "node:assert/strict";
import { test } from "node:test";

import type { AuditEntry, ModelRecord, Ports, StoredRecord } from "../src/core/ports.ts";
import { createVisor } from "../src/core/scenarios.ts";

import { repository, revision, scope } from "./fixture.ts";

const time = "2026-12-23T00:00:00.000Z";

const snapshot = { revision, files: [{ path: "z.demo", content: "Z" }, { path: "a.demo", content: "A" }] };

function setup() {
  const audit: AuditEntry[] = [];
  const records = new Map<string, StoredRecord>();
  let closed = false;
  let calls = 0;
  const models = new Map<string, ModelRecord>();

  const ports: Ports = {
    models: { read: (owner, source) => models.get(JSON.stringify([owner, source])) },
    snapshots: { read: (owner, id) => records.get(JSON.stringify([owner, id])) },
    audit: { append(entry) {
      audit.push(entry);
    } },
    commit(change, entry) {
      if (change.kind === "models") {
        models.set(JSON.stringify([entry.owner, change.revision]), change.record);
      } else {
        records.set(JSON.stringify([entry.owner, change.record.id]), change.record);
      }
      audit.push(entry);

      return true;
    },
    cache: { read: () => undefined, write: () => undefined },
    selectVaultPaths: () => [],
    loadFiles: () => snapshot,
    loadDirectory: () => ({ snapshot, selection: { paths: [], totalBytes: 0, visitedEntries: 0 }, confirm() {} }),
    knowledge: () => ({ notes: [], links: [], broken: [], mentions: [] }),
    graph: () => () => ({ incoming: [], outgoing: [], broken: [] }),
    search: (_, model) => ({ modules: () => model.modules, notes: () => [] }),
    active: () => !closed,
    close() {
      closed = true;
    },
    now: () => time,
    requestId: () => "local",
    digest: (text) => `ключ-${text}`,
    analyze(files) {
      calls += 1;

      return {
        modules: files.map(({ path }) => ({ id: path, name: path, paths: [path] })),
        dependencies: [],
        tests: [],
      };
    },
  };

  return { ports, visor: createVisor(ports), audit, closed: () => closed, calls: () => calls };
}

await test("Сценарии принимают другой анализатор и хранилище в памяти", () => {
  const { visor, audit, closed } = setup();
  const { modelId } = visor.index(scope, snapshot);
  const { modules } = visor.findModules(scope, { revision, query: ".demo" });
  assert.deepEqual(modules.map(({ id }) => id), ["a.demo", "z.demo"]);
  const result = visor.getContext(scope, { modelId, revision, moduleIds: ["a.demo", "z.demo"], include: [] });
  assert.equal(result.generatedAt, time);
  assert.match(modelId, /^ключ-/u);
  assert.match(result.contextId, /^ключ-/u);
  assert.ok(audit.every((entry) => entry.time === time && entry.outcome === "ok"));
  const input = { revision, contextId: result.contextId };
  const request = { version: 1, method: "visor.readContext", requestId: "client", input };
  assert.deepEqual(visor.request(scope, request), { version: 1, requestId: "client", ok: true, data: result });
  assert.deepEqual(audit.map((entry) => entry.requestId), ["local", "local", "local", "client"]);
  assert.throws(() => visor.readContext({ ...scope, projectId: "other" }, input), { code: "not-found" });
  visor.close();
  assert.ok(closed());
});

await test("Без разрешения на запись анализатор не получает файлы, а отказ попадает в аудит", () => {
  const { visor, calls, audit } = setup();
  assert.throws(() => visor.index({ ...scope, grants: [] }, snapshot), { code: "forbidden" });
  assert.equal(calls(), 0);
  assert.equal(audit[0]?.outcome, "forbidden");
  visor.close();
});

await test("Замена анализатора не перезаписывает закреплённую модель при том же отпечатке", () => {
  const { visor, ports } = setup();
  const first = visor.index(scope, snapshot);
  const other = createVisor({
    ...ports,
    analyze: () => ({ modules: [], dependencies: [], tests: [] }),
  });
  assert.deepEqual(other.index(scope, snapshot), first);
  assert.equal(other.findModules(scope, { revision, query: "" }).modules.length, 2);
  assert.throws(() => other.index(scope, { revision, files: [] }), { code: "stale-revision" });
  other.close();
});

await test("Подмена загрузки, знаний, графа и поиска. Подготовка один раз после проверки прав", () => {
  const { ports } = setup();
  const calls: string[] = [];
  const visor = createVisor({
    ...ports,
    selectVaultPaths: (root) => [`${root}/a.demo`],
    loadFiles() {
      calls.push("чтение");

      return snapshot;
    },
    knowledge() {
      calls.push("знания");

      return { notes: [], links: [], broken: [], mentions: [] };
    },
    graph() {
      calls.push("граф");

      return () => ({ incoming: [], outgoing: [], broken: ["нет"] });
    },
    search() {
      calls.push("поиск");

      return { modules: () => [], notes: () => [] };
    },
  });
  const input = { repository, ref: "main", root: "demo", paths: ["a.demo", "z.demo"] };
  assert.deepEqual(visor.selectVaultPaths(input.root), ["demo/a.demo"]);
  assert.throws(() => visor.indexVault({ ...scope, grants: [] }, input), { code: "forbidden" });
  assert.deepEqual(calls, []);
  visor.indexVault(scope, input);
  assert.deepEqual(visor.findModules(scope, { revision, query: "" }).modules, []);
  assert.deepEqual(visor.links(scope, { revision, path: "a.demo" }).broken, ["нет"]);
  assert.deepEqual(visor.findNotes(scope, { revision, query: "" }), []);
  assert.deepEqual(calls, ["чтение", "знания", "граф", "поиск"]);
  visor.close();
  assert.throws(() => visor.selectVaultPaths(input.root), { code: "temporarily-unavailable" });
});
