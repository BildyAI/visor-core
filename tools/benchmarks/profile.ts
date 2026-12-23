import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { arch, platform } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";

import { z } from "zod";

import { profiles } from "./fixture.ts";
import { median } from "./measure.ts";

const { values } = parseArgs({ options: {
  runs: { type: "string", default: "5" },
  profile: { type: "string", default: "all" },
} });
const runs = Number(values.runs);
assert.ok(Number.isSafeInteger(runs) && runs > 0, "--runs должен быть положительным целым");
const profile = z.enum(["all", "small", "large"]).parse(values.profile);
const stage = z.record(z.string(), z.number().nonnegative());
const sample = z.strictObject({
  sha: z.string(),
  modelId: z.string(),
  samples: z.strictObject({ cold: stage, repeat: stage, edit: stage }),
});

function summarize(rows: Record<string, number>[]) {
  return Object.fromEntries(Object.keys(rows[0] ?? {}).map((key) => {
    const data = rows.map((row) => {
      const ms = row[key];
      assert.ok(ms !== undefined);

      return ms;
    });

    return [key, median(data)];
  }));
}

function profileGroups(groups: number) {
  const measurements = Array.from({ length: runs }, () => {
    const output = execFileSync(process.execPath, [
      "--experimental-test-module-mocks",
      "--disable-warning=ExperimentalWarning",
      join(import.meta.dirname, "profile-worker.ts"),
      String(groups),
    ], { encoding: "utf8" });

    return sample.parse(JSON.parse(output));
  });
  const first = measurements[0];
  assert.ok(first);
  const samples = measurements.map((row) => {
    assert.equal(row.sha, first.sha);
    assert.equal(row.modelId, first.modelId);

    return row.samples;
  });
  const mediansMs = {
    cold: summarize(samples.map((row) => row.cold)),
    repeat: summarize(samples.map((row) => row.repeat)),
    edit: summarize(samples.map((row) => row.edit)),
  };

  return { groups, initialSha: first.sha, editedModelId: first.modelId, mediansMs, samples };
}

const results = Object.fromEntries(Object.entries(profiles)
  .filter(([name]) => profile === "all" || profile === name)
  .map(([name, groups]) => [name, profileGroups(groups)]));
const environment = { node: process.version, platform: platform(), arch: arch() };
process.stdout.write(`${JSON.stringify({ environment, runs, results }, null, 2)}\n`);
