import assert from "node:assert/strict";

import type { ContextSnapshot, Revision, Scope, Visor } from "../../src/index.ts";

import { group } from "./fixture.ts";

export const repository = {
  provider: "local",
  instance: "https://benchmark.invalid",
  id: "synthetic-vault",
  path: "benchmark/vault",
};
export const scope: Scope = {
  subjectId: "benchmark",
  workspaceId: "benchmark",
  projectId: "vault",
  grants: [
    { repository, permission: "model.write" },
    { repository, permission: "modules.read" },
    { repository, permission: "context.read" },
  ],
};

export function queries(revision: Revision) {
  const item = group(0);

  return {
    modules: { revision, query: item.module },
    notes: { revision, query: item.token },
  };
}

export function verifySearch(visor: Visor, revision: Revision, modelId: string) {
  const query = queries(revision);
  const item = group(0);
  const result = visor.findModules(scope, query.modules);
  assert.equal(result.modelId, modelId);
  assert.deepEqual(result.modules.map(({ id }) => id), [item.module]);
  const notes = visor.findNotes(scope, query.notes);
  assert.deepEqual(notes.map(({ path }) => path), [item.note]);
  assert.deepEqual(notes[0]?.properties, { id: item.token, tags: ["benchmark", "calculation"] });
  assert.ok(notes[0]?.text.includes(item.architecture));
}

export function verifyLinks(visor: Visor, revision: Revision, groups: number) {
  const item = group(0);
  const links = (path: string) => visor.links(scope, { revision, path });
  assert.deepEqual(links(item.module), {
    incoming: [
      { from: item.test, to: item.module, kind: "test" },
      { from: item.note, to: item.module, kind: "link" },
    ],
    outgoing: [{ from: item.module, to: item.helper, kind: "import" }],
    broken: [],
  });
  assert.deepEqual(links(item.note), {
    incoming: [{ from: item.guide, to: item.note, kind: "link" }],
    outgoing: [
      { from: item.note, to: item.module, kind: "link" },
      { from: item.note, to: group(1).guide, kind: "link" },
    ],
    broken: ["архив-правил"],
  });
  assert.deepEqual(links(item.guide).incoming, [
    { from: group(groups - 1).note, to: item.guide, kind: "link" },
  ]);
}

export function verifyContext(context: ContextSnapshot) {
  const item = group(0);
  assert.deepEqual(context.moduleIds, [item.module]);
  assert.deepEqual(context.dependencies, [{ from: item.module, to: item.helper }]);
  assert.deepEqual(context.tests, [item.test]);
  assert.deepEqual(context.architecture, [item.architecture]);
  assert.deepEqual(context.sources, [item.module, item.helper, item.test, item.note].sort()
    .map((path) => ({ path, revision: context.revision })));
}
