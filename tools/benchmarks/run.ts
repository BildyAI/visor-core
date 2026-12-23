import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { arch, cpus, platform, release, tmpdir, totalmem } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";

import { generate, profiles } from "./fixture.ts";
import { median } from "./measure.ts";

const { values } = parseArgs({ options: {
  profile: { type: "string", default: "all" },
  runs: { type: "string", default: "5" },
  searches: { type: "string", default: "20" },
} });

function count(value: string, option: string) {
  const result = Number(value);
  assert.ok(/^\d+$/u.test(value) && Number.isSafeInteger(result) && result > 0, `--${option}: нужно целое число > 0`);

  return result;
}

const { profile } = values;
assert.ok(profile === "all" || profile === "small" || profile === "large", "--profile: all, small или large");
const runs = count(values.runs, "runs");
const searches = count(values.searches, "searches");

interface Usage {
  bytes: number;
  allocatedBytes: number;
}
interface Sample {
  revision: { sha: string };
  modelId: string;
  selection: ReturnType<typeof generate>;
  openMs: number;
  coldIndexMs: number;
  repeatIndexMs: number;
  firstModuleSearchMs: number;
  moduleSearchMs: number;
  noteSearchMs: number;
  coldPeakRssKiB: number;
  coldHeapBytes: number;
  searchPeakRssKiB: number;
  coldState: Usage;
  measuredState: Usage;
  cache: Usage;
  recoverySearchCheckMs: number;
}

function summarize({ selection, revision, modelId, coldState, measuredState, cache, ...timingsAndMemory }: Sample) {
  const metrics: Record<string, number> = {
    ...timingsAndMemory,
    coldStateBytes: coldState.bytes,
    coldStateAllocatedBytes: coldState.allocatedBytes,
    measuredStateBytes: measuredState.bytes,
    measuredStateAllocatedBytes: measuredState.allocatedBytes,
    cacheBytes: cache.bytes,
    cacheAllocatedBytes: cache.allocatedBytes,
  };

  return { identity: { revision, modelId, selection }, metrics };
}

const temporary = realpathSync(mkdtempSync(join(tmpdir(), "visor-bench-vault-")));
try {
  const results = Object.entries(profiles).filter(([name]) => profile === "all" || profile === name)
    .map(([name, groups]) => {
      const root = join(temporary, name);
      const expected = generate(root, groups);
      const samples = Array.from({ length: runs }, () => {
        const output = execFileSync(process.execPath, [
          join(import.meta.dirname, "worker.ts"),
          root,
          String(groups),
          String(searches),
        ], { encoding: "utf8" });

        // Данные поступают из worker.ts этой же версии через stdout.
        // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
        const sample: Sample = JSON.parse(output);

        return summarize(sample);
      });
      const first = samples[0];
      assert.ok(first);
      for (const sample of samples) {
        assert.deepEqual(sample.identity.selection, expected);
        assert.deepEqual(sample.identity, first.identity);
      }
      const raw = samples.map(({ metrics }) => metrics);
      const medians = Object.fromEntries(Object.keys(first.metrics).map((key) => {
        const observations = raw.map((sample) => {
          const value = sample[key];
          assert.ok(Number.isFinite(value) && value !== undefined, key);

          return value;
        });

        return [key, median(observations)];
      }));

      return {
        profile: name,
        groups,
        files: expected.paths.length,
        totalBytes: expected.totalBytes,
        visitedEntries: expected.visitedEntries,
        sha: first.identity.revision.sha,
        modelId: first.identity.modelId,
        medians,
        samples: raw,
      };
    });
  const environment = {
    node: process.version,
    npm: process.env.npm_config_user_agent,
    platform: platform(),
    release: release(),
    arch: arch(),
    cpu: cpus()[0]?.model,
    logicalCpus: cpus().length,
    ramBytes: totalmem(),
  };
  process.stdout.write(`${JSON.stringify({ environment, runs, searches, results }, null, 2)}\n`);
} finally {
  rmSync(temporary, { recursive: true });
}
