import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  copyFileSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execPath } from "node:process";

const dir = mkdtempSync(join(tmpdir(), "visor-pack-"));

function checkConsumer(archive) {
  const cwd = join(dir, "consumer");
  mkdirSync(cwd);
  writeFileSync(join(cwd, "package.json"), JSON.stringify({ private: true, type: "module" }));
  copyFileSync(join(import.meta.dirname, "../example/consumer.mjs"), join(cwd, "consumer.mjs"));
  const options = { cwd, stdio: "inherit" };
  execFileSync("npm", [
    "install",
    "--ignore-scripts",
    "--no-audit",
    "--no-fund",
    "--prefer-offline",
    "--strict-peer-deps",
    archive,
  ], options);
  assert.ok(lstatSync(join(cwd, "node_modules", "visor-core")).isDirectory());
  for (const phase of ["initial", "restart"]) {
    execFileSync(execPath, ["consumer.mjs", phase], options);
  }
}

try {
  execFileSync("npm", ["pack", "--ignore-scripts", "--pack-destination", dir], { stdio: "inherit" });
  const [archive] = readdirSync(dir);
  execFileSync("tar", ["-xzf", join(dir, archive), "-C", dir]);
  const root = join(dir, "package");
  const files = readdirSync(root, { recursive: true });
  assert.ok(files.includes("dist/index.js"));
  assert.ok(files.includes("dist/index.d.ts"));
  assert.ok(!files.includes("example"), "В архив попали примеры");
  assert.ok(!files.includes("tools"), "В архив попали служебные утилиты");
  assert.ok(!files.includes(join("docs", "benchmarks.md")), "В архив попал отчёт бенчмарка");
  const manifest = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
  const runtime = [manifest.dependencies, manifest.optionalDependencies, manifest.peerDependencies];
  assert.doesNotMatch(JSON.stringify(runtime), /sqlite/iu);
  for (const file of files) {
    assert.doesNotMatch(file, /\.sqlite(?:3)?(?:-|$)/iu);
    if (/\.[cm]?js$/u.test(file)) {
      assert.doesNotMatch(readFileSync(join(root, file), "utf8"), /node:sqlite/u, file);
    }
  }
  checkConsumer(join(dir, archive));
} finally {
  rmSync(dir, { recursive: true, force: true });
}
