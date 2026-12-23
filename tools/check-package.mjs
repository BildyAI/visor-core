import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dir = mkdtempSync(join(tmpdir(), "visor-pack-"));

try {
  execFileSync("npm", ["pack", "--ignore-scripts", "--pack-destination", dir], { stdio: "inherit" });
  const [archive] = readdirSync(dir);
  execFileSync("tar", ["-xzf", join(dir, archive), "-C", dir]);
  const root = join(dir, "package");
  const files = readdirSync(root, { recursive: true });
  assert.ok(files.includes("dist/index.js"));
  assert.ok(files.includes("dist/index.d.ts"));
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
} finally {
  rmSync(dir, { recursive: true, force: true });
}
