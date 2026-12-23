import assert from "node:assert/strict";
import { linkSync, symlinkSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";

import { openVisor, VaultDiscoveryLimitError } from "../src/index.ts";
import type { VaultDiscoveryLimits } from "../src/index.ts";

import { vaultFixture } from "./fixture.ts";

await test("Приложение разрешает точные корни, а обязательные исключения устойчивы к отрицаниям", (t) => {
  const { root, write, writeAll, open } = vaultFixture(t);
  const state = join(root, "application-data");
  const visor = open({ excludePaths: ["manual", "manual-file.md"] }, state);
  write(".gitignore", "!**\n");
  writeAll(`.git/a.md
nested/.obsidian/a.md
nested/node_modules/a.ts
token.md
passwords/a.md
application-data/a.md
manual/a.md
manual-file.md
manual-keep/a.md
a.md
image.png
`);
  write("../outside.md");
  linkSync(join(root, "..", "outside.md"), join(root, "hard.md"));
  symlinkSync(join(root, "..", "outside.md"), join(root, "link.md"));
  symlinkSync(dirname(root), join(root, "outside"));
  symlinkSync(root, join(root, "cycle"));
  symlinkSync(join(root, "a.md"), join(root, "internal.md"));
  write("../outside.ignore", "*");
  symlinkSync(join(root, "..", "outside.ignore"), join(root, "nested/.gitignore"));
  write("nested/b.md");
  const alias = join(dirname(root), "alias");
  symlinkSync(root, alias);
  assert.deepEqual(visor.selectVaultPaths(root), ["a.md", "manual-keep/a.md", "nested/b.md"]);
  for (const forbidden of [dirname(root), join(root, "nested"), alias, state, `${root}/../state`]) {
    assert.throws(() => visor.selectVaultPaths(forbidden), { code: "invalid-input" });
  }
  const aliasVisor = openVisor(":memory:", { vaultDiscovery: { allowedRoots: [alias] } });
  t.after(() => aliasVisor.close());
  assert.throws(() => aliasVisor.selectVaultPaths(alias), { code: "invalid-input" });
  const noRoots = openVisor(":memory:");
  t.after(() => noRoots.close());
  assert.throws(() => noRoots.selectVaultPaths(root), { code: "invalid-input" });
});

await test("Лимиты дают типизированную диагностику, пустой результат допустим", (t) => {
  const { root, write, open } = vaultFixture(t);
  assert.deepEqual(open().selectVaultPaths(root), []);
  write(".gitignore", "miss\n");
  write("nested/.gitignore", "miss\n");
  write("top.md", "12");
  write("nested/other.ts", "34");
  const limits: VaultDiscoveryLimits = {
    maxDepth: 1,
    maxEntries: 5,
    maxFiles: 2,
    maxFileBytes: 2,
    maxTotalBytes: 4,
    maxIgnoreBytes: 10,
  };
  assert.deepEqual(open({ limits }).selectVaultPaths(root), ["nested/other.ts", "top.md"]);
  for (const [limit, maximum] of Object.entries(limits)) {
    const visor = open({ limits: { ...limits, [limit]: maximum - 1 } });
    assert.throws(() => visor.selectVaultPaths(root), {
      name: VaultDiscoveryLimitError.name,
      code: "invalid-input",
      limit,
      maximum: maximum - 1,
    });
  }
});
