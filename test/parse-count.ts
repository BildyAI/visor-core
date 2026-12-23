import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
import { mock } from "node:test";

import ts from "typescript";
import { parseDocument as parseYaml, visit } from "yaml";

const sourceParses: string[] = [];
let markdownParses = 0;
const createSourceFile: typeof ts.createSourceFile = (path, ...args) => {
  sourceParses.push(path);

  return ts.createSourceFile(path, ...args);
};
const parseDocument: typeof parseYaml = (...args) => {
  markdownParses += 1;

  return parseYaml(...args);
};

mock.module("typescript", { exports: { default: { ...ts, createSourceFile } } });
mock.module("yaml", { exports: { visit, parseDocument } });

const { openVisor } = await import("../src/index.ts");
const { repository, revision, scope, snapshot } = await import("./fixture.ts");
const [, , state, suffix, root, projectId = scope.projectId] = process.argv;
assert.ok(state && suffix);
const owner = { ...scope, projectId };
const visor = openVisor(state);
try {
  let source = { ...revision, sha: suffix.repeat(40) };
  let modelId: string;
  if (root && root !== "-") {
    const indexed = visor.indexVault(owner, { root, paths: readdirSync(root), repository, ref: "main" });
    source = indexed.revision;
    ({ modelId } = indexed);
  } else {
    ({ modelId } = visor.index(owner, { ...snapshot, revision: source }));
  }
  const paths = root && root !== "-" ? ["app.ts", "readme.md"] : ["src/cart.ts", "docs/design.md"];
  const links = paths.map((path) => visor.links(owner, { revision: source, path }));
  const modules = visor.findModules(owner, { revision: source, query: "" });
  const notes = visor.findNotes(owner, { revision: source, query: "" });
  process.stdout.write(JSON.stringify({ modelId, links, modules, notes, sourceParses, markdownParses }));
} finally {
  visor.close();
}
