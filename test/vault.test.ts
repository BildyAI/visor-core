import assert from "node:assert/strict";
import { linkSync, mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import type { TestContext } from "node:test";

import { openVisor } from "../src/index.ts";

import { repository, scope, storePath } from "./fixture.ts";

function setup(t: TestContext) {
  const root = storePath(t);
  mkdirSync(root);
  const visor = openVisor(":memory:");
  t.after(() => visor.close());
  const source = { root, repository, ref: "local" };
  const load = (...paths: string[]) => visor.indexVault(scope, { ...source, paths });

  return { root, visor, load, source };
}

await test("Незакрытые конструкции не замедляют поиск и не поглощают соседние ссылки", (t) => {
  const { root, visor, load } = setup(t);
  const malformed = ["](".repeat(8000), "[[a|".repeat(4000), `${"[[a#".repeat(4000)}]`];
  const prose = "[[[one|alias [x]] [text](two#anchor) `three.md` [[one]] [[missing]]";
  const header = "---\nrefs: |-\n  [[unclosed|\n  [[property]]\n---\n";
  const content = header + [...Array.from({ length: 20 }, () => malformed).flat(), prose].join("\n");
  const paths = ["one.md", "two.md", "three.md", "property.md"];
  for (const path of paths) {
    writeFileSync(join(root, path), "");
  }
  writeFileSync(join(root, "note.md"), content);
  const start = performance.now();
  const { revision } = load("note.md", ...paths);
  assert.ok(performance.now() - start < 2000, "Поиск по незакрытым конструкциям занял больше двух секунд");
  const { outgoing, broken } = visor.links(scope, { revision, path: "note.md" });
  assert.deepEqual(outgoing.map(({ to }) => to), ["property.md", "one.md", "two.md", "three.md"]);
  assert.deepEqual(broken, ["missing"]);
});

await test("SHA выбранного дерева совпадает с Git, правка файла не наследует прежнюю ревизию", (t) => {
  const { root, visor, load, source } = setup(t);
  writeFileSync(join(root, "a.md"), "Привет\n");
  const first = load("a.md");
  assert.equal(first.revision.sha, "2ef3da804be4d143ceafdf240fa2c5b7e398e8af");
  writeFileSync(join(root, "a.md"), "Привет!\n");
  assert.notEqual(load("a.md").revision.sha, first.revision.sha);
  const forged = { ...source, paths: ["a.md"], sha: first.revision.sha };
  assert.throws(() => visor.indexVault(scope, forged), { code: "invalid-input" });
  assert.equal(visor.findNotes(scope, { revision: first.revision, query: "" })[0]?.text, "Привет\n");
});

await test("Свойства, поиск заметок, прямые и обратные ссылки, тесты и зависимости", (t) => {
  const { root, visor, load } = setup(t);
  mkdirSync(join(root, "notes"));
  const text = "Расчёт [[cart.ts#sum|корзины]] и [цены](../price.ts).";
  const header = "---\nid: cart\nstatus: принято\ntags: [заказ, поиск]\nсм: '[[Правила]]'\n---";
  writeFileSync(join(root, "notes/cart.md"), `${header}\n${text}\n[[Удалено]]\n[Сайт](https://demo.invalid)`);
  writeFileSync(join(root, "Правила.md"), "[Читать](notes/cart.md#расчёт)");
  writeFileSync(join(root, "cart.ts"), "import './price'; throw Error('Не запускать')");
  writeFileSync(join(root, "price.ts"), "");
  writeFileSync(join(root, "cart.test.ts"), "import './cart'");
  const paths = ["cart.ts", "notes/cart.md", "price.ts", "cart.test.ts", "Правила.md"];
  const { revision, modelId } = load(...paths);
  assert.deepEqual(load(...paths.reverse()), { revision, modelId });
  const notes = visor.findNotes(scope, { revision, query: "  ПРИНЯТО" });
  assert.equal(notes.length, 1);
  assert.deepEqual(notes[0]?.properties.tags, ["заказ", "поиск"]);
  assert.ok(Object.isFrozen(notes[0]?.properties));
  assert.deepEqual(visor.findNotes(scope, { revision, query: "корзины" }), notes);
  const links = (path: string) => visor.links(scope, { revision, path });
  assert.deepEqual(links("notes/cart.md").broken, ["Удалено"]);
  assert.deepEqual(links("notes/cart.md").incoming, [{ from: "Правила.md", to: "notes/cart.md", kind: "link" }]);
  assert.deepEqual(links("Правила.md").incoming.map(({ from }) => from), ["notes/cart.md"]);
  assert.deepEqual(links("cart.ts").incoming.map(({ kind }) => kind), ["test", "link"]);
  assert.deepEqual(links("cart.ts").outgoing, [{ from: "cart.ts", to: "price.ts", kind: "import" }]);
  const context = visor.getContext(scope, { revision, modelId, moduleIds: ["cart.ts"], include: ["architecture"] });
  assert.deepEqual(context.architecture, [text]);
  assert.deepEqual(context.sources.map(({ path }) => path), ["cart.ts", "notes/cart.md"]);
  const limited = { ...scope, grants: scope.grants.filter(({ permission }) => permission !== "context.read") };
  assert.throws(() => visor.links(limited, { revision, path: "cart.ts" }), { code: "forbidden" });
  assert.throws(() => visor.findNotes(limited, { revision, query: "" }), { code: "forbidden" });
  assert.throws(() => visor.links({ ...scope, projectId: "другой" }, { revision, path: "cart.ts" }), {
    code: "not-found",
  });
});

await test("Загрузчик отклоняет выход за корень, ссылки, бинарные, лишние и служебные файлы", (t) => {
  const { root, visor, load, source } = setup(t);
  const outside = join(root, "..", "other.md");
  writeFileSync(outside, "вне");
  symlinkSync(outside, join(root, "sym.md"));
  symlinkSync(join(root, ".."), join(root, "dir"));
  linkSync(outside, join(root, "hard.md"));
  writeFileSync(join(root, "big.md"), Buffer.alloc(1024 * 1024 + 1, 42));
  writeFileSync(join(root, "bad.md"), Buffer.from([255]));
  writeFileSync(join(root, "null.ts"), "\0");
  writeFileSync(join(root, "token.md"), "закрыто");
  writeFileSync(join(root, "a.txt"), "пропустить");
  mkdirSync(join(root, ".obsidian"));
  writeFileSync(join(root, ".obsidian/a.md"), "закрыто");
  for (const path of [
    "../other.md",
    "sym.md",
    "dir/other.md",
    "hard.md",
    "big.md",
    "bad.md",
    "null.ts",
    ".obsidian/a.md",
    "token.md",
    "a.txt",
    "missing.ts",
    outside,
  ]) {
    assert.throws(() => load(path), { code: "invalid-input" }, path);
  }
  const denied = { ...scope, grants: [] };
  assert.throws(() => visor.indexVault(denied, { ...source, paths: ["missing.md"] }), { code: "forbidden" });
  const disk = openVisor(join(root, "private"));
  t.after(() => disk.close());
  writeFileSync(join(root, "a.md"), "заметка");
  assert.throws(() => disk.indexVault(scope, { ...source, paths: ["a.md"] }), { code: "invalid-input" });
});

await test("Повреждённые свойства, неоднозначные id и конфликт останавливают загрузку", (t) => {
  const { load, root } = setup(t);
  writeFileSync(join(root, "b.md"), "---\nid: one\n---");
  for (const data of ["id: one", "id: 2", "id: ", "a: [", "id: x\nid: y", "x: &a test\ny: *a", "x: !run a"]) {
    writeFileSync(join(root, "a.md"), `---\n${data}\n---`);
    assert.throws(() => load("a.md", "b.md"), { code: "invalid-input" }, data);
  }
  writeFileSync(join(root, "a.md"), "<<<<<<< main\nзаметка");
  assert.throws(() => load("a.md"), { code: "invalid-input" });
});
