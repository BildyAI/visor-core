import assert from "node:assert/strict";
import { appendFileSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { mock } from "node:test";

import type { Ports } from "../../src/core/ports.ts";
import { createVisor } from "../../src/core/scenarios.ts";
import { vaultDirectory } from "../../src/vault/directory.ts";

import { generate, group } from "./fixture.ts";
import { timed } from "./measure.ts";
import { repository, scope, verifyLinks, verifySearch } from "./verify.ts";

function counters() {
  return {
    discovery: 0,
    readFiles: 0,
    readModel: 0,
    readAnalysis: 0,
    sources: 0,
    markdown: 0,
    confirm: 0,
    history: 0,
    writeIndex: 0,
    writeAnalysis: 0,
  };
}

let phases = counters();

function measure<TArgs extends unknown[], TResult>(key: keyof typeof phases, run: (...args: TArgs) => TResult) {
  return (...args: TArgs) => {
    const { result, ms } = timed(() => run(...args));
    phases[key] += ms;

    return result;
  };
}

// Считаем только первый обход. Повторный входит в confirm вместе с проверкой метаданных.
const directory: typeof vaultDirectory = (discover, read) => {
  const load = vaultDirectory(discover, measure("readFiles", read));

  return (input) => {
    const { result, ms } = timed(() => load(input));
    phases.discovery = ms - phases.readFiles;

    return { ...result, confirm: measure("confirm", () => result.confirm()) };
  };
};

function instrument(ports: Ports) {
  const { parseBatch } = ports;
  assert.ok(parseBatch);

  return createVisor({
    ...ports,
    models: { read: measure("readModel", ports.models.read.bind(ports.models)) },
    parseBatch(...args) {
      const batch = measure("readAnalysis", parseBatch)(...args);
      assert.ok(batch);

      return { ...batch, save: measure("writeAnalysis", batch.save) };
    },
    analyze: measure("sources", ports.analyze),
    knowledge: measure("markdown", ports.knowledge),
    commit: measure("history", ports.commit),
    audit: { append: measure("history", ports.audit.append.bind(ports.audit)) },
    cache: { ...ports.cache, write: measure("writeIndex", ports.cache.write.bind(ports.cache)) },
  });
}

mock.module("../../src/core/scenarios.ts", { exports: { createVisor: instrument } });
mock.module("../../src/vault/directory.ts", { exports: { vaultDirectory: directory } });
const { openVisor } = await import("../../src/index.ts");
const groups = Number(process.argv[2]);
assert.ok(Number.isSafeInteger(groups) && groups > 1 && groups <= 400);
const temporary = realpathSync(mkdtempSync(join(tmpdir(), "visor-phases-")));
try {
  const root = join(temporary, "vault");
  const expected = generate(root, groups);
  const visor = openVisor(join(temporary, "state"), { vaultDiscovery: { allowedRoots: [root] } });
  try {
    function sample() {
      phases = counters();
      const { result, ms } = timed(() => visor.indexDirectory(scope, { root, repository, ref: "synthetic" }));
      const other = ms - Object.values(phases).reduce((sum, value) => sum + value, 0);
      assert.ok(other >= 0 && phases.readFiles > 0 && phases.confirm > 0 && phases.history > 0);
      assert.deepEqual(result.selection.paths, expected.paths);

      return { result, metrics: { ...phases, other, total: ms } };
    }

    const cold = sample();
    const repeat = sample();
    assert.deepEqual(repeat.result, cold.result);
    appendFileSync(join(root, group(0).module), "// one edit\n");
    const edit = sample();
    assert.notEqual(edit.result.modelId, cold.result.modelId);
    const { revision, modelId } = edit.result;
    verifyLinks(visor, revision, groups);
    verifySearch(visor, revision, modelId);
    const samples = { cold: cold.metrics, repeat: repeat.metrics, edit: edit.metrics };
    process.stdout.write(JSON.stringify({ sha: cold.result.revision.sha, modelId, samples }));
  } finally {
    visor.close();
  }
} finally {
  rmSync(temporary, { recursive: true, force: true });
}
