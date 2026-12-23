import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { promisify } from "node:util";

import { openVisor, readKnowledgeModelV2 } from "../src/index.ts";

import { storePath, revision, scope, selection, snapshot } from "./fixture.ts";
import { commits, events, record } from "./history.ts";

// Получены на исходной версии v1 при тех же файлах и времени.
const modelId = "795d74347e5201a0737d4a5785f3b77fcb368c8c59d8c65f22b3afeb435ef601";
const contextId = "1ba677bf43ddeac9c3844151494048cf14f88e6700777ef8cf113f053573a5a0";
const generatedAt = "2026-01-01T00:00:00.000Z";
const run = promisify(execFile);

function history(filename: string) {
  return ["models", "contexts"].flatMap((kind) => commits(filename, kind).sort().map((directory) =>
    ["record.json", "audit.json"].map((file) => readFileSync(join(directory, file)))));
}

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

await test("Проекция эталона v1 переживает перезапуск без изменения моделей и снимков", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse(generatedAt) });
  const filename = storePath(t);
  const visor = openVisor(filename);
  t.after(() => visor.close());
  assert.deepEqual(visor.index(scope, snapshot), { modelId });
  const context = visor.getContext(scope, selection(visor));
  assert.equal(context.contextId, contextId);
  const modules = visor.findModules(scope, { revision, query: "" });
  const before = history(filename);
  const systemId = "system";
  const input = { revision, modelId, systemId };
  const projection = visor.projectKnowledgeModelV2(scope, input);
  const system = { workspaceId: scope.workspaceId, projectId: scope.projectId, systemId };
  assert.deepEqual(projection.data.system, system);
  const model = readKnowledgeModelV2(system, projection);
  assert.deepEqual(model.sources.map((source) => [source.resource, source.revision]), [
    [revision.repository, { kind: "git", sha: revision.sha }],
  ]);
  const modulePaths = model.components.filter(({ kind }) => kind === "module").map(({ path }) => path);
  assert.deepEqual(modulePaths.sort(), modules.modules.flatMap(({ paths }) => paths).sort());
  const paths = new Map(model.components.map(({ id, path }) => [id, path]));
  const cart = model.facts.filter((fact) => paths.get(fact.subjectId) === "src/cart.ts");
  const imports = cart.filter(({ relation }) => relation?.kind === "import")
    .flatMap(({ targetId }) => targetId === null ? [] : [paths.get(targetId)]);
  assert.deepEqual(imports.sort(), context.dependencies.map(({ to }) => to).sort());
  const tests = new Map(model.components.filter(({ kind }) => kind === "test").map(({ id, path }) => [id, path]));
  const cartTests = model.facts.filter(({ subjectId, targetId, relation }) => relation?.kind === "verifies"
    && targetId !== null && paths.get(targetId) === "src/cart.ts" && tests.has(subjectId));
  assert.deepEqual(cartTests.map(({ subjectId }) => tests.get(subjectId)).sort(), [...context.tests].sort());
  assert.deepEqual(cart.filter(({ target }) => target === null).map(({ value }) => value), [
    { path: "README.md", text: context.architecture[0] },
    { path: "docs/design.md", text: context.architecture[1] },
  ]);
  visor.close();
  rmSync(join(filename, "cache"), { recursive: true });
  rmSync(join(filename, "analysis-cache"), { recursive: true });

  const { stdout } = await run(process.execPath, ["test/reopen.ts", filename, contextId, systemId]);
  assert.deepEqual(JSON.parse(stdout), { modules, context, projection });
  assert.deepEqual(history(filename), before);
  assert.deepEqual(events(filename).filter((row) => row.get("method") === "projectKnowledgeModelV2")
    .map((row) => row.get("outcome")), ["ok", "ok"]);
});

await test("Проекция проверяет владельца, ревизию, идентификатор и оба права на репозиторий", (t) => {
  const filename = storePath(t);
  const visor = openVisor(filename);
  t.after(() => visor.close());
  assert.deepEqual(visor.index(scope, snapshot), { modelId });
  const input = { revision, modelId, systemId: "system" };
  const stored = record(filename, "models");
  const foreign = { ...scope, subjectId: "guest", projectId: "foreign" };
  assert.throws(() => visor.projectKnowledgeModelV2(foreign, input), { code: "not-found" });
  const foreignRecord = visor.index(foreign, snapshot);
  assert.throws(() => visor.projectKnowledgeModelV2(foreign, input), { code: "stale-revision" });
  assert.throws(() => visor.projectKnowledgeModelV2(scope, { ...input, ...foreignRecord }), {
    code: "stale-revision",
  });
  const foreignWorkspace = { ...scope, workspaceId: "foreign" };
  assert.throws(() => visor.projectKnowledgeModelV2(foreignWorkspace, input), { code: "not-found" });
  for (const substitute of [{ ...revision, ref: "other" }, { ...revision, sha: "2".repeat(40) }]) {
    const changed = { ...input, revision: substitute };
    assert.throws(() => visor.projectKnowledgeModelV2(scope, changed), { code: "not-found" });
  }
  const spoofed = { ...input, workspaceId: scope.workspaceId, projectId: scope.projectId };
  assert.throws(() => visor.projectKnowledgeModelV2(foreign, spoofed), { code: "invalid-input" });

  writeFileSync(stored, "{}");
  const otherRepository = { ...revision.repository, path: "demo/other" };
  for (const permission of ["modules.read", "context.read"] as const) {
    const limited = {
      ...scope,
      subjectId: permission,
      grants: [
        ...scope.grants.filter((grant) => grant.permission !== permission),
        { repository: otherRepository, permission },
      ],
    };
    assert.throws(() => visor.projectKnowledgeModelV2(limited, input), { code: "forbidden" });
  }
  const denied = events(filename).filter((row) => row.get("method") === "projectKnowledgeModelV2");
  assert.equal(denied.length, 8);
  assert.equal(new Set(denied.map((row) => row.get("requestId"))).size, denied.length);
  const guest = denied.find((row) => row.get("subject") === foreign.subjectId && row.get("outcome") === "not-found");
  assert.equal(guest?.get("owner"), JSON.stringify([foreign.workspaceId, foreign.projectId, revision.repository]));
  const forbidden = denied.filter((row) => row.get("outcome") === "forbidden").map((row) => row.get("subject")).sort();
  assert.deepEqual(forbidden, ["context.read", "modules.read"]);
});
