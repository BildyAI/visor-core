import assert from "node:assert/strict";
import { test } from "node:test";

import type { Scope } from "../src/index.ts";

import { indexed, repository, revision, scope, selection, snapshot } from "./fixture.ts";

await test("Каждый вызов проверяет текущее право именно для указанного репозитория", (t) => {
  const visor = indexed(t);
  const input = selection(visor);
  const { contextId } = visor.getContext(scope, input);
  const caller: Scope = { ...scope, subjectId: "reader", grants: [{ repository, permission: "context.read" }] };
  assert.equal(visor.readContext(caller, { revision, contextId }).contextId, contextId);
  assert.throws(() => visor.index(caller, snapshot), { code: "forbidden" });
  assert.throws(() => visor.findModules(caller, { revision, query: "" }), { code: "forbidden" });
  caller.grants = [
    { repository, permission: "modules.read" },
    { repository: { ...repository, id: "99" }, permission: "context.read" },
  ];
  assert.throws(() => visor.getContext(caller, input), { code: "forbidden" });
  assert.throws(() => visor.readContext(caller, { revision, contextId }), { code: "forbidden" });
});

await test("Ресурс, рабочая область и проект изолируют даже одинаковые данные с тем же SHA", (t) => {
  const visor = indexed(t);
  const input = selection(visor);
  const { contextId } = visor.getContext(scope, input);
  for (const field of [
    { provider: "other" },
    { id: "99" },
    { instance: "https://code.invalid.evil" },
    { path: "demo/shop/api" },
    { path: "demo/shopping" },
  ]) {
    const other = { ...repository, ...field };
    const target = { ...revision, repository: other };
    assert.throws(() => visor.readContext(scope, { revision: target, contextId }), { code: "forbidden" });
    const delegated = { ...scope, grants: scope.grants.map((grant) => ({ ...grant, repository: other })) };
    assert.throws(() => visor.readContext(delegated, { revision: target, contextId }), { code: "not-found" });
  }
  for (const caller of [{ ...scope, workspaceId: "other" }, { ...scope, projectId: "other" }]) {
    assert.throws(() => visor.findModules(caller, { revision, query: "" }), { code: "not-found" });
    const { modelId } = visor.index(caller, snapshot);
    assert.notEqual(modelId, input.modelId);
    assert.throws(() => visor.getContext(caller, input), { code: "stale-revision" });
    assert.throws(() => visor.readContext(caller, { contextId, revision }), { code: "not-found" });
  }
});

await test("Чужой ref, SHA и идентификатор модели не дают подменить контекст", (t) => {
  const visor = indexed(t);
  const input = selection(visor);
  const { contextId } = visor.getContext(scope, input);
  for (const other of [{ ...revision, ref: "dev" }, { ...revision, sha: "a".repeat(40) }]) {
    visor.index(scope, { revision: other, files: [] });
    assert.throws(() => visor.getContext(scope, { ...input, revision: other }), { code: "stale-revision" });
    assert.throws(() => visor.readContext(scope, { revision: other, contextId }), {
      code: "stale-revision",
      action: "refresh",
    });
  }
  assert.throws(() => visor.getContext(scope, { ...input, moduleIds: ["missing"] }), { code: "not-found" });
  assert.throws(() => visor.readContext(scope, { revision, contextId: "missing" }), { code: "not-found" });
});

await test("Валидация отклоняет неоднозначные пути, дубли, подмену origin и повреждённые входы", (t) => {
  const visor = indexed(t);
  const invalid = { code: "invalid-input" };
  const file = { path: "a.ts", content: "" };
  assert.throws(() => visor.index(scope, { revision, files: [file, file] }), invalid);
  for (const path of ["a/../b.ts", "a//b.ts", "./x.ts", "/a.ts", "C:\\a.ts", "a\0b.ts"]) {
    assert.throws(() => visor.index(scope, { revision, files: [{ ...file, path }] }), invalid);
  }
  for (const bad of [
    { sha: "1".repeat(39) },
    { sha: "A".repeat(40) },
    { ref: "  " },
    { repository: { ...repository, instance: "https://code.invalid/path" } },
    { repository: { ...repository, path: "demo/%2e%2e/shop" } },
  ]) {
    assert.throws(() => visor.findModules(scope, { revision: { ...revision, ...bad }, query: "" }), invalid);
  }
  const input = selection(visor);
  for (const moduleIds of [[], ["same", "same"], [""]]) {
    assert.throws(() => visor.getContext(scope, { ...input, moduleIds }), invalid);
  }
  assert.throws(() => visor.getContext(scope, { ...input, include: ["tests", "tests"] }), invalid);
  assert.throws(() => visor.getContext({ ...scope, subjectId: "" }, input), invalid);
});

await test("Конверт A3 проверяет версию, метод, поля, права и возвращает исходный requestId", (t) => {
  const visor = indexed(t);
  const command = { version: 1, requestId: "request", method: "visor.findModules", input: { revision, query: "cart" } };
  assert.deepEqual(visor.request(scope, command), {
    version: 1,
    requestId: "request",
    ok: true,
    data: visor.findModules(scope, command.input),
  });
  const input = selection(visor);
  const result = visor.request(scope, { ...command, method: "visor.getContext", input });
  assert.ok(result.ok && "contextId" in result.data);
  const read = { ...command, method: "visor.readContext", input: { revision, contextId: result.data.contextId } };
  assert.deepEqual(visor.request(scope, read), result);
  for (const [change, code] of [
    [{ method: null }, "invalid-input"],
    [{ version: 2 }, "unsupported-version"],
    [{ method: "index" }, "unsupported-capability"],
    [{ method: "toString" }, "unsupported-capability"],
    [{ grants: scope.grants }, "invalid-input"],
    [{ input: { ...command.input, subjectId: "admin" } }, "invalid-input"],
    [{ method: "visor.getContext", input: { ...input, include: ["secrets"] } }, "invalid-input"],
  ] as const) {
    const response = visor.request(scope, { ...command, ...change });
    assert.ok(!response.ok);
    assert.equal(response.error.code, code);
    assert.equal(response.error.action, "stop");
    assert.equal(response.requestId, command.requestId);
  }
  const denied = visor.request({ ...scope, grants: [] }, read);
  assert.ok(!denied.ok);
  assert.equal(denied.error.code, "forbidden");
  assert.throws(() => visor.request(scope, null), { code: "invalid-input" });
});
