import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { argv, cwd, stdout } from "node:process";

import { openVisor } from "visor-core";

const mode = argv[2];
assert.ok(mode === "initial" || mode === "restart", "Usage: node consumer.mjs initial|restart");

const root = join(cwd(), "consumer-vault");
const state = join(cwd(), "consumer-state");
const snapshotFile = join(cwd(), "consumer-snapshot.json");
const modulePath = "src/cart.ts";
const dependencyPath = "src/price.ts";
const testPath = "test/cart.test.ts";
const notePath = "notes/cart.md";
const originalNote = "[Cart totals](../src/cart.ts) use the listed price.";
const updatedNote = "[Cart totals](../src/cart.ts) use the price in cents.";

const repository = { provider: "local", instance: "https://consumer.invalid", id: "shop", path: "demo/shop" };
const scope = {
  subjectId: "consumer",
  workspaceId: "demo",
  projectId: "shop",
  grants: [
    { repository, permission: "model.write" },
    { repository, permission: "modules.read" },
    { repository, permission: "context.read" },
  ],
};

if (mode === "initial") {
  mkdirSync(root);
  for (const folder of ["src", "test", "notes"]) {
    mkdirSync(join(root, folder));
  }
  writeFileSync(join(root, dependencyPath), "export const price = 100;\n");
  writeFileSync(join(root, modulePath), "import { price } from './price.js';\nexport const total = price * 2;\n");
  writeFileSync(join(root, testPath), "import { total } from '../src/cart.js';\nif (total !== 200) throw Error();\n");
  writeFileSync(join(root, notePath), `${originalNote}\n`);
}

const visor = openVisor(state, { vaultDiscovery: { allowedRoots: [root] } });
try {
  const { revision, modelId } = visor.indexDirectory(scope, { root, repository, ref: "local" });
  const { modules } = visor.findModules(scope, { revision, query: modulePath });
  assert.equal(modules.length, 1);
  const [cart] = modules;
  assert.ok(cart.paths.includes(modulePath));

  const snapshot = visor.getContext(scope, {
    revision,
    modelId,
    moduleIds: [cart.id],
    include: ["dependencies", "tests", "architecture"],
  });
  assert.deepEqual(snapshot.dependencies, [{ from: cart.id, to: dependencyPath }]);
  assert.deepEqual(snapshot.tests, [testPath]);
  assert.ok(snapshot.sources.some((source) => source.path === notePath));

  if (mode === "initial") {
    assert.deepEqual(snapshot.architecture, [originalNote]);
    writeFileSync(snapshotFile, `${JSON.stringify(snapshot, null, 2)}\n`);
    writeFileSync(join(root, notePath), `${updatedNote}\n`);
  } else {
    const original = JSON.parse(readFileSync(snapshotFile, "utf8"));
    assert.notEqual(revision.sha, original.revision.sha);
    assert.notEqual(modelId, original.modelId);
    assert.deepEqual(snapshot.architecture, [updatedNote]);

    const read = { revision: original.revision, contextId: original.contextId };
    assert.deepEqual(visor.readContext(scope, read), original);

    const foreignScope = { ...scope, projectId: "other-shop" };
    assert.throws(() => visor.readContext(foreignScope, read), { code: "not-found" });
  }
} finally {
  visor.close();
}

stdout.write(`${mode}: ok\n`);
