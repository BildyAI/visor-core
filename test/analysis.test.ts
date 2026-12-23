import assert from "node:assert/strict";
import { test } from "node:test";

import { openVisor } from "../src/index.ts";

import { indexed, revision, scope, selection } from "./fixture.ts";

await test("Поиск выделяет модули исходников и учитывает имя и путь без учёта регистра", (t) => {
  const visor = indexed(t);
  const find = (query: string) => visor.findModules(scope, { revision, query }).modules;
  assert.equal(find("").length, 6);
  assert.deepEqual(find(" CART "), [{ name: "cart", id: "src/cart.ts", paths: ["src/cart.ts"] }]);
  assert.deepEqual(find("rate/"), [{ name: "index", id: "src/rate/index.ts", paths: ["src/rate/index.ts"] }]);
  assert.deepEqual(find("spec"), []);
});

await test("Пробельное имя модуля сохраняется, идентификатор остаётся путём", (t) => {
  const visor = openVisor(":memory:");
  t.after(() => visor.close());
  const path = "src/ .ts";
  const { modelId } = visor.index(scope, { revision, files: [{ path, content: "" }] });
  assert.deepEqual(visor.findModules(scope, { revision, query: "" }), {
    revision,
    modelId,
    modules: [{ id: path, name: " ", paths: [path] }],
  });
  assert.throws(() => visor.getContext(scope, { revision, modelId, moduleIds: [" "], include: [] }), {
    code: "invalid-input",
  });
});

await test("Граф по синтаксису исключает комментарии, строки и дубли, связывает тесты и документацию", (t) => {
  const visor = indexed(t);
  const input = selection(visor);
  const context = visor.getContext(scope, input);
  assert.equal(context.modelId, input.modelId);
  assert.deepEqual(context.moduleIds, input.moduleIds);
  assert.deepEqual(context.sections, input.include);
  assert.deepEqual(context.dependencies, ["price.ts", "rate/index.ts", "utils.js", "lazy.mts"]
    .map((path) => ({ from: "src/cart.ts", to: `src/${path}` })));
  assert.deepEqual(context.tests, ["src/cart.spec.ts", "test/cart.js"]);
  assert.deepEqual(context.architecture, [
    "Расчёт заказа в `src/cart.ts`.",
    "Связь с [корзиной](../src/cart.ts#data).",
  ]);
  const paths = [
    "README.md",
    "docs/design.md",
    "src/cart.spec.ts",
    "src/cart.ts",
    "src/lazy.mts",
    "src/price.ts",
    "src/rate/index.ts",
    "src/utils.js",
    "test/cart.js",
  ];
  assert.deepEqual(context.sources, paths.map((path) => ({ path, revision })));
  assert.equal(new Date(context.generatedAt).toISOString(), context.generatedAt);
});

await test("Импорты и реэкспорты связывают модули независимо от имён и псевдонимов символов", (t) => {
  const visor = openVisor(":memory:");
  t.after(() => visor.close());
  const from = "src/экран.tsx";
  const content = [
    "import { Кнопка as Вид } from './кнопка.jsx';",
    "import type { Цвет as Тон } from './цвет.js';",
    "export { Кнопка as Ссылка } from './ссылка.js';",
    "import кодек = require('./кодек.cjs');",
    "const показать = (цвет: Тон) => <Вид цвет={цвет} />;",
  ].join("\n");
  const targets = ["src/кнопка.tsx", "src/цвет.ts", "src/ссылка.ts", "src/кодек.cts"];
  const { modelId } = visor.index(scope, {
    revision,
    files: [{ path: from, content }, ...targets.map((path) => ({ path, content: "" }))],
  });
  const context = visor.getContext(scope, { revision, modelId, moduleIds: [from], include: ["dependencies"] });
  assert.deepEqual(context.dependencies, targets.map((to) => ({ from, to })));
});

await test("Разделы отличают пустой ответ от пропущенных данных и ограничивают происхождение", (t) => {
  const visor = indexed(t);
  const input = selection(visor);
  const none = visor.getContext(scope, { ...input, include: [] });
  assert.deepEqual(none.sections, []);
  assert.deepEqual(none.dependencies, []);
  assert.deepEqual(none.architecture, []);
  assert.deepEqual(none.tests, []);
  assert.deepEqual(none.sources, [{ path: "src/cart.ts", revision }]);
  const empty = visor.getContext(scope, { ...input, moduleIds: ["src/price.ts"], include: ["tests"] });
  assert.deepEqual(empty.sections, ["tests"]);
  assert.deepEqual(empty.tests, []);
  assert.deepEqual(empty.sources, [{ path: "src/price.ts", revision }]);
  const both = visor.getContext(scope, { ...input, moduleIds: ["src/cart.ts", "src/other.tsx"], include: ["tests"] });
  assert.deepEqual(both.tests, ["src/cart.spec.ts", "src/other.test.ts", "test/cart.js"]);
  assert.deepEqual(both.architecture, []);
  assert.deepEqual(both.dependencies, []);
});

await test("Возвращённые данные глубоко заморожены, объекты вызывающего кода остаются независимыми", (t) => {
  const visor = indexed(t);
  const input = structuredClone(selection(visor));
  const context = visor.getContext(scope, input);
  assert.equal(Reflect.deleteProperty(context.dependencies, "0"), false);
  assert.equal(Reflect.set(context.revision.repository, "id", "замена"), false);
  assert.ok(Object.isFrozen(visor.findModules(scope, { revision, query: "" }).modules));
  input.moduleIds.length = 0;
  input.revision.ref = "dev";
  assert.deepEqual(context.moduleIds, ["src/cart.ts"]);
  assert.deepEqual(visor.readContext(scope, { revision, contextId: context.contextId }), context);
});
