import assert from "node:assert/strict";
import { renameSync, rmSync } from "node:fs";
import { join, posix } from "node:path";
import { test } from "node:test";

import type { DirectoryIndex, Visor } from "../src/index.ts";

import { repository, scope, storePath, vaultFixture } from "./fixture.ts";

function publicView(visor: Visor, { revision, selection: { paths } }: DirectoryIndex, extra: string[]) {
  const queries = ["", "  MAIN ", "  NEEDLE ", "stable", "edited", "shared", "fallback"];
  const modules = queries.map((query) => visor.findModules(scope, { revision, query }));
  const context = visor.getContext(scope, {
    revision,
    modelId: modules[0]?.modelId ?? assert.fail("Модель не найдена"),
    moduleIds: ["main.ts"],
    include: ["dependencies", "tests", "architecture"],
  });

  return {
    modules,
    notes: queries.map((query) => visor.findNotes(scope, { revision, query })),
    links: [...new Set([...paths, ...extra])].map((path) => visor.links(scope, { revision, path })),
    context: { ...context, contextId: "", generatedAt: "" },
  };
}

await test("Изменения Vault дают тот же публичный результат, что чистая пересборка", (t) => {
  const state = storePath(t);
  const { root, write, open } = vaultFixture(t);
  const input = { root, repository, ref: "main" };
  const extra = ["second/shared.md", "shared.md", "target.js", "target.ts", "notes/renamed.md"];
  write("main.ts", "import \"./target.js\"; import \"./fallback\"; import \"./missing\"");
  write("fallback/index.ts", "import \"../main\"");
  write("tests/main.test.ts", "import \"../target.js\"; import \"../main\"");
  write("notes/main.md", "---\nrelated: '[[shared]]'\n---\n[[shared#Topic|alias]]\n[code](../target.js)\n`main.ts`");
  write("first/shared.md", "[[notes/main]]\nNeedle");
  write("stable.ts", "import \"./main\"");
  write("stable.md", "[[stable.ts]]");
  const memory = open();

  function compare() {
    const visor = open(undefined, state);
    const actual = visor.indexDirectory(scope, input);
    const cold = open();
    assert.deepEqual(cold.indexDirectory(scope, input), actual);
    assert.deepEqual(memory.indexDirectory(scope, input), actual);
    const expected = publicView(cold, actual, extra);
    assert.deepEqual(publicView(visor, actual, extra), expected);
    assert.deepEqual(publicView(memory, actual, extra), expected);
    cold.close();

    return { visor, actual };
  }

  const first = compare();
  const { revision, modelId } = first.actual;
  const original = first.visor.getContext(scope, { revision, modelId, moduleIds: ["main.ts"], include: ["tests"] });
  first.visor.close();

  write("target.ts", "import \"./main\"");
  write("missing.ts", "export {}");
  write("second/shared.md", "another Needle");
  const ambiguous = compare();
  const note = ambiguous.visor.links(scope, { revision: ambiguous.actual.revision, path: "notes/main.md" });
  assert.deepEqual(note.broken, ["shared", "shared", "../target.js"]);
  ambiguous.visor.close();

  write("target.js", "export {}");
  write("fallback.ts", "export {}");
  write("shared.md", "[main](notes/main.md)");
  write("notes/main.md", "Edited [[shared]]\n[code](../target.js)\n`main.ts`");
  const preferred = compare();
  assert.deepEqual(preferred.visor.links(scope, { revision: preferred.actual.revision, path: "target.js" }).incoming, [
    { from: "main.ts", to: "target.js", kind: "import" },
    { from: "tests/main.test.ts", to: "target.js", kind: "test" },
    { from: "notes/main.md", to: "target.js", kind: "link" },
  ]);
  preferred.visor.close();

  renameSync(join(root, "shared.md"), join(root, "notes/renamed.md"));
  rmSync(join(root, "second/shared.md"));
  rmSync(join(root, "target.js"));
  rmSync(join(root, "fallback.ts"));
  write("main.ts", "import \"./target.js\"; import \"./fallback\"");
  write("tests/main.test.ts", "import \"../missing\"");
  const restored = compare();
  const links = restored.visor.links(scope, { revision: restored.actual.revision, path: "notes/main.md" });
  assert.deepEqual(links.outgoing, [
    { from: "notes/main.md", to: "first/shared.md", kind: "link" },
    { from: "notes/main.md", to: "main.ts", kind: "link" },
  ]);
  assert.deepEqual(restored.visor.readContext(scope, { revision, contextId: original.contextId }), original);
  assert.throws(() => restored.visor.readContext(
    { ...scope, projectId: "other" },
    { revision, contextId: original.contextId },
  ), { code: "not-found" });
  const beforeRecovery = publicView(restored.visor, restored.actual, extra);
  restored.visor.close();
  rmSync(join(state, "cache"), { recursive: true });
  rmSync(join(state, "analysis-cache"), { recursive: true });
  assert.deepEqual(publicView(open(undefined, state), restored.actual, extra), beforeRecovery);
});

await test("Граф и поисковые поля неизменённых файлов переиспользуются после открытия хранилища", (t) => {
  const state = storePath(t);
  const { root, write, open } = vaultFixture(t);
  const input = { root, repository, ref: "main" };
  write("steady.ts", "import \"./steady-dependency\"");
  write("steady-dependency.ts", "export {}");
  write("steady.md", "[stable](steady-dependency.ts)");
  write("changing.ts", "import \"./new-target\"");
  write("changing.md", "[new](new-target.ts)");
  const initial = open(undefined, state);
  initial.indexDirectory(scope, input);
  initial.close();
  write("new-target.ts", "export {}");

  const warm = open(undefined, state);
  const observePaths = t.mock.method(posix, "join");
  const observeSearch = t.mock.method(String.prototype, "toLowerCase");
  const { revision } = warm.indexDirectory(scope, input);
  observePaths.mock.restore();
  observeSearch.mock.restore();
  const probes = observePaths.mock.calls.flatMap(({ arguments: parts }) => parts);
  const searchKeys = observeSearch.mock.calls.map(({ this: key }) => key);

  assert.ok(probes.includes("./new-target"));
  assert.ok(probes.includes("new-target.ts"));
  assert.ok(!probes.includes("./steady-dependency"));
  assert.ok(!probes.includes("steady-dependency.ts"));
  assert.ok(!searchKeys.includes("steady"));
  assert.ok(!searchKeys.includes("steady.md\n{}\n[stable](steady-dependency.ts)"));
  assert.ok(!searchKeys.includes("changing.md\n{}\n[new](new-target.ts)"));
  assert.ok(searchKeys.includes("new-target"));
  assert.deepEqual(warm.links(scope, { revision, path: "new-target.ts" }).incoming, [
    { from: "changing.ts", to: "new-target.ts", kind: "import" },
    { from: "changing.md", to: "new-target.ts", kind: "link" },
  ]);
});
