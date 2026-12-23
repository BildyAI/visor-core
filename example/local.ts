import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { openVisor } from "../src/index.ts";
import type { Scope } from "../src/index.ts";

const repository = { provider: "local", instance: "https://demo.invalid", id: "1", path: "demo/shop" };
const scope: Scope = {
  subjectId: "demo",
  workspaceId: "local",
  projectId: "shop",
  grants: [
    { repository, permission: "model.write" },
    { repository, permission: "modules.read" },
    { repository, permission: "context.read" },
  ],
};

const directory = mkdtempSync(join(realpathSync.native(tmpdir()), "visor-"));
const root = join(directory, "shop");
const state = join(directory, "state");
const files = [
  [".gitignore", "notes/draft.md\n"],
  ["src/price.ts", "export const price = 100"],
  ["src/cart.ts", "import { price } from './price.js'; export const total = price * 2"],
  ["test/cart.ts", "import { total } from '../src/cart'; if (total !== 200) throw Error()"],
  ["notes/cart.md", "---\nid: shop-cart\nstatus: принято\n---\nРасчёт [[src/cart.ts|корзины]]. См. [[price]]."],
  ["notes/price.md", "[Цена](../src/price.ts) задана в копейках."],
  ["notes/draft.md", "Черновик заметки."],
] as const;

try {
  for (const folder of ["notes", "src", "test"]) {
    mkdirSync(join(root, folder), { recursive: true });
  }
  for (const [path, content] of files) {
    writeFileSync(join(root, path), content);
  }

  const visor = openVisor(state, { vaultDiscovery: { allowedRoots: [root] } });
  const { revision, modelId, selection } = visor.indexDirectory(scope, { root, repository, ref: "local" });
  const { modules } = visor.findModules(scope, { revision, query: "cart" });
  const snapshot = visor.getContext(scope, {
    revision,
    modelId,
    moduleIds: modules.map((module) => module.id),
    include: ["dependencies", "tests", "architecture"],
  });
  console.log("Дерево", revision.sha);
  console.log("Отбор", selection);
  console.log("Модули", modules);
  console.log("Зависимости", snapshot.dependencies);
  console.log("Тесты", snapshot.tests);
  console.log("Архитектура", snapshot.architecture);
  console.log("Источники", snapshot.sources.map((source) => source.path));
  visor.close();

  rmSync(join(state, "cache"), { recursive: true });
  const reopened = openVisor(state);
  try {
    const context = reopened.readContext(scope, { revision, contextId: snapshot.contextId });
    console.log("Снимок после удаления кэша", context.contextId);
    console.log("Заметки", reopened.findNotes(scope, { revision, query: "принято" }));
    console.log("Обратные ссылки", reopened.links(scope, { revision, path: "notes/price.md" }).incoming);
  } finally {
    reopened.close();
  }
} finally {
  rmSync(directory, { recursive: true, force: true });
}
