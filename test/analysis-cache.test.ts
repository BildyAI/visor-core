import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHmac } from "node:crypto";
import { readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { promisify } from "node:util";

import { openVisor } from "../src/index.ts";

import { revision, scope, selection, storePath, vaultFixture } from "./fixture.ts";

const run = promisify(execFile);

async function index(state: string, suffix: string, ...options: string[]) {
  const { stdout } = await run(process.execPath, [
    "--experimental-test-module-mocks",
    "test/parse-count.ts",
    state,
    suffix,
    ...options,
  ]);
  const data: unknown = JSON.parse(stdout);

  assert.ok(data && typeof data === "object" && "links" in data && "sourceParses" in data && "markdownParses" in data);

  return data;
}

function batches(state: string) {
  const folder = join(state, "analysis-cache");

  return readdirSync(folder).map((file) => join(folder, file));
}

await test("После перезапуска разбирается один изменённый JS-тест или Markdown", async (t) => {
  const { root, write } = vaultFixture(t);
  const state = storePath(t);
  write("app.ts", "import \"./target.js\"");
  write("target.ts", "export {}");
  write("app.test.js", "require(\"./app\")");
  write("readme.md", "---\nid: note\n---\n[[target.ts]]");
  const first = await index(state, "1", root);
  assert.deepEqual(first.sourceParses, ["app.test.js", "app.ts", "target.ts"]);
  assert.equal(first.markdownParses, 1);
  write("app.test.js", "require(\"./app\"); require(\"./target\")");
  const changedTest = await index(state, "1", root);
  assert.deepEqual(changedTest.sourceParses, ["app.test.js"]);
  assert.equal(changedTest.markdownParses, 0);
  assert.partialDeepStrictEqual(changedTest, {
    links: [
      { incoming: [{ from: "app.test.js", to: "app.ts", kind: "test" }] },
      { outgoing: [{ from: "readme.md", to: "target.ts", kind: "link" }] },
    ],
  });

  renameSync(join(root, "target.ts"), join(root, "moved.ts"));
  const moved = await index(state, "1", root);
  assert.deepEqual(moved.sourceParses, []);
  assert.equal(moved.markdownParses, 0);
  assert.deepEqual(moved.links, [
    { incoming: [{ from: "app.test.js", to: "app.ts", kind: "test" }], outgoing: [], broken: [] },
    { incoming: [], outgoing: [], broken: ["target.ts"] },
  ]);
  write("readme.md", "---\nid: note\n---\n[[moved.ts]]");
  const changedNote = await index(state, "1", root);
  assert.deepEqual(changedNote.sourceParses, []);
  assert.equal(changedNote.markdownParses, 1);
  assert.partialDeepStrictEqual(changedNote, {
    links: [{ outgoing: [] }, { outgoing: [{ from: "readme.md", to: "moved.ts", kind: "link" }] }],
  });
  assert.equal(batches(state).length, 1);
});

await test("Промахи, смена манифеста, подмена и отказ кэша сохраняют результат и историю v1", async (t) => {
  const state = storePath(t);
  const first = await index(state, "1");
  assert.partialDeepStrictEqual(first, { sourceParses: ["src/cart.spec.ts", "src/cart.ts"] });
  const visor = openVisor(state);
  const context = visor.getContext(scope, selection(visor));
  visor.close();

  const original = batches(state)[0] ?? assert.fail("Ожидался пакет разбора");
  const saved = readFileSync(original, "utf8");
  const body = saved.slice(65);
  function replace(text: string) {
    const key = readFileSync(join(state, "analysis-cache-key", "key"), "utf8");
    const slot = original.slice(-69, -5);
    const tag = createHmac("sha256", Buffer.from(key, "hex")).update(slot).update(text).digest("hex");
    writeFileSync(original, `${tag}\n${text}`);
  }

  // Корректный подписанный пакет с одним отсутствующим результатом.
  const entries: unknown = JSON.parse(body);
  assert.ok(entries && typeof entries === "object" && "entries" in entries && Array.isArray(entries.entries));
  replace(JSON.stringify({ ...entries, entries: entries.entries.slice(1) }));
  assert.deepEqual((await index(state, "2")).sourceParses, ["src/cart.spec.ts"]);

  async function checkManifest(suffix: string, incompatible: string) {
    assert.notEqual(incompatible, body);
    replace(incompatible);
    assert.deepEqual(await index(state, suffix), await index(":memory:", suffix));
  }
  await checkManifest("3", body.replace("\"parameters\":\"provided\"", "\"parameters\":\"vault\""));
  await checkManifest("4", body.replace("\"analyzer\":[1,", "\"analyzer\":[2,"));
  await checkManifest("5", body.replace("\"version\":1", "\"version\":2"));

  const foreign = await index(state, "6", "-", "another");
  assert.deepEqual(foreign, await index(":memory:", "6", "-", "another"));
  const other = batches(state).find((file) => file !== original);
  assert.ok(other);
  writeFileSync(original, readFileSync(other));
  assert.deepEqual(await index(state, "7"), await index(":memory:", "7"));

  const intact = readFileSync(original, "utf8");
  const tampered = intact.replace("external", "forged");
  assert.notEqual(tampered, intact);
  writeFileSync(original, tampered);
  assert.deepEqual(await index(state, "8"), await index(":memory:", "8"));

  const folder = join(state, "analysis-cache");
  rmSync(folder, { recursive: true });
  assert.deepEqual(await index(state, "9"), await index(":memory:", "9"));
  rmSync(folder, { recursive: true });
  writeFileSync(folder, "unavailable");
  assert.deepEqual(await index(state, "a"), await index(":memory:", "a"));

  const reopened = openVisor(state);
  try {
    assert.deepEqual(reopened.readContext(scope, { revision, contextId: context.contextId }), context);
    assert.partialDeepStrictEqual(reopened.findModules(scope, { revision, query: "" }), { modelId: context.modelId });
    const denied = () => reopened.readContext({ ...scope, grants: [] }, { revision, contextId: context.contextId });
    assert.throws(denied, { code: "forbidden" });
  } finally {
    reopened.close();
  }
});
