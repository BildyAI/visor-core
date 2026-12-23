import { posix } from "node:path";

import ts from "typescript";

import type { Model } from "./contract.ts";
import type { Analyze, WatchTarget } from "./core/ports.ts";
import { deriveDirectly, parseDirectly } from "./core/ports.ts";

const extensions = [".ts", ".tsx", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs"];
export const typescriptVersion = ts.version;
const replacements = new Map([
  [".js", [".ts", ".tsx"]],
  [".jsx", [".tsx"]],
  [".mjs", [".mts"]],
  [".cjs", [".cts"]],
]);

function isSource(path: string): boolean {
  return extensions.includes(posix.extname(path)) && !/\.d\.[cm]?ts$/u.test(path);
}

function isTest(path: string): boolean {
  return /(?:^|\/)(?:__tests__|tests?)\/|\.(?:spec|test)\.[^.]+$/u.test(path);
}

function imports(path: string, content: string): string[] {
  const names = new Set<string>();
  const file = ts.createSourceFile(path, content, ts.ScriptTarget.Latest);
  function visit(node: ts.Node): void {
    let specifier: ts.Node | undefined;
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
      specifier = node.moduleSpecifier;
    } else if (ts.isExternalModuleReference(node)) {
      specifier = node.expression;
    } else if (ts.isCallExpression(node) && (
      node.expression.kind === ts.SyntaxKind.ImportKeyword
      || (ts.isIdentifier(node.expression) && node.expression.text === "require")
    )) {
      [specifier] = node.arguments;
    }
    if (specifier && ts.isStringLiteralLike(specifier)) {
      names.add(specifier.text);
    }
    ts.forEachChild(node, visit);
  }
  visit(file);

  return [...names];
}

function resolveImport(files: Set<string>, path: string, name: string, watch: WatchTarget): string | undefined {
  if (!/^\.\.?\//u.test(name)) {
    return undefined;
  }
  const target = posix.join(posix.dirname(path), name);
  watch(target);
  if (files.has(target)) {
    return target;
  }
  const ext = posix.extname(target);
  const candidates = (replacements.get(ext) ?? []).map((suffix) => target.slice(0, -ext.length) + suffix);
  for (const base of [target, posix.join(target, "index")]) {
    for (const suffix of extensions) {
      candidates.push(base + suffix);
    }
  }

  return candidates.find((candidate) => {
    watch(candidate);

    return files.has(candidate);
  });
}

export const analyze: Analyze = (files, parse = parseDirectly, derive = deriveDirectly) => {
  const sources = files.filter((file) => isSource(file.path));
  const modules = new Set(sources.filter((file) => !isTest(file.path)).map((file) => file.path));
  const dependencies: Model["dependencies"] = [];
  const tests: Model["tests"] = [];
  for (const { path, content } of sources) {
    const names = parse(posix.extname(path), content, () => imports(path, content));
    const targets = derive("imports", path, (watch) => {
      const unique = new Set<string>();
      for (const name of names) {
        const target = resolveImport(modules, path, name, watch);
        if (target && target !== path) {
          unique.add(target);
        }
      }

      return [...unique];
    });
    for (const to of targets) {
      if (isTest(path)) {
        tests.push({ moduleId: to, path });
      } else {
        dependencies.push({ from: path, to });
      }
    }
  }

  return {
    modules: Array.from(modules, (id) => ({
      id,
      name: posix.basename(id, posix.extname(id)),
      paths: [id],
    })),
    dependencies,
    tests,
  };
};
