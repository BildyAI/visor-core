import assert from "node:assert/strict";
import { test } from "node:test";

import { repository, scope, vaultFixture } from "./fixture.ts";

await test("Вложенные .gitignore учитывают область, порядок, отрицания, экранирование и тип пути", (t) => {
  const { root, write, writeAll, open } = vaultFixture(t);
  write(".gitignore", `*.tsx
closed/
!closed/rescue.md
reopen/
scratch/
/root-only.md
**/archive/*.md
\\#draft.md
\\!draft.md
case.md
space.md${"   "}
`);
  write("notes/.gitignore", `!keep.tsx
/local.md
nested/**/drop.md
excluded/
!excluded/open.md
!reopen/
!scratch/
`);
  write("notes/reopen/.gitignore", "/skip.md\n");
  write("closed/.gitignore", "!rescue.md\n");
  writeAll(`#draft.md
!draft.md
case.md
space.md
root-only.md
archive/a.md
notes/archive/b.md
closed/rescue.md
scratch/a.md
notes/excluded/open.md
notes/keep.tsx
notes/drop.tsx
keep.tsx
notes/local.md
notes/nested/root-only.md
notes/nested/local.md
notes/nested/sub/drop.md
notes/reopen/ok.md
notes/reopen/skip.md
notes/scratch/keep.md
notes/scratch/deep/keep.md
archive/folder/c.md
docs/local.md
`);
  write("docs/Case.md");
  write("docs/.gitignore", "local.md/\n");
  const visor = open();
  const expected = [
    "archive/folder/c.md",
    "docs/Case.md",
    "docs/local.md",
    "notes/keep.tsx",
    "notes/nested/local.md",
    "notes/nested/root-only.md",
    "notes/reopen/ok.md",
    "notes/scratch/deep/keep.md",
    "notes/scratch/keep.md",
  ];
  const paths = visor.selectVaultPaths(root);
  assert.deepEqual(paths, expected);
  assert.deepEqual(visor.selectVaultPaths(root), paths);
  const { revision } = visor.indexVault(scope, { root, repository, ref: "local", paths });
  assert.equal(visor.findNotes(scope, { revision, query: "" }).length, expected.length - 1);
  assert.doesNotThrow(() => visor.indexVault(scope, { root, repository, ref: "explicit", paths: ["case.md"] }));
});
