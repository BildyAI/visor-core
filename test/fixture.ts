import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { TestContext } from "node:test";

import { openVisor } from "../src/index.ts";
import type { GetContext, RepositorySnapshot, Scope, VaultDiscoveryPolicy, Visor } from "../src/index.ts";

export const repository = { provider: "local", instance: "https://code.invalid", id: "42", path: "demo/shop" };
export const revision = { repository, ref: "main", sha: "1".repeat(40) };
export const scope: Scope = {
  subjectId: "user",
  workspaceId: "space",
  projectId: "shop",
  grants: [
    { repository, permission: "model.write" },
    { repository, permission: "context.read" },
    { repository, permission: "modules.read" },
  ],
};

export const snapshot: RepositorySnapshot = {
  revision,
  files: [
    {
      path: "src/cart.ts",
      content: [
        "import { price } from './price.js'",
        "import type { Rate } from './rate'",
        "export { price } from './price'",
        "const utils = require('./utils')",
        "const lazy = import('./lazy.mjs')",
        "import x from 'external'",
        "// import './other'",
        "const text = \"require('./other')\"",
        "throw Error('Этот код запрещено запускать')",
      ].join("\n"),
    },
    { path: "src/price.ts", content: "export const price = 10" },
    { path: "src/rate/index.ts", content: "export type Rate = number" },
    { path: "src/utils.js", content: "module.exports = {}" },
    { path: "src/lazy.mts", content: "export default 1" },
    { path: "src/other.tsx", content: "import './cart'" },
    { path: "src/types.d.ts", content: "declare const a: number" },
    { path: "src/cart.spec.ts", content: "import './cart'" },
    { path: "test/cart.js", content: "require('../src/cart.js')" },
    { path: "src/other.test.ts", content: "import './other'" },
    { path: "docs/design.md", content: "Связь с [корзиной](../src/cart.ts#data).\nСм. `src/other.tsx`." },
    { path: "README.md", content: "Расчёт заказа в `src/cart.ts`." },
  ],
};

export function selection(visor: Visor): GetContext {
  const { modelId, modules } = visor.findModules(scope, { revision, query: "cart" });

  return {
    revision,
    modelId,
    moduleIds: modules.map((module) => module.id),
    include: ["dependencies", "tests", "architecture"],
  };
}

export function storePath(t: TestContext) {
  const directory = mkdtempSync(join(process.cwd(), ".test-visor-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));

  return join(directory, "state");
}

export function vaultFixture(t: TestContext) {
  const root = storePath(t);
  mkdirSync(root);
  function write(path: string, content = "") {
    const filename = join(root, path);
    mkdirSync(dirname(filename), { recursive: true });
    writeFileSync(filename, content);
  }
  function writeAll(paths: string) {
    for (const path of paths.trim().split("\n")) {
      write(path);
    }
  }
  function open(policy?: Omit<VaultDiscoveryPolicy, "allowedRoots">, state = ":memory:") {
    const visor = openVisor(state, { vaultDiscovery: { ...policy, allowedRoots: [root] } });
    t.after(() => visor.close());

    return visor;
  }

  return { root, write, writeAll, open };
}

export function indexed(t: TestContext, filename = ":memory:") {
  const visor = openVisor(filename);
  t.after(() => visor.close());
  visor.index(scope, snapshot);

  return visor;
}
