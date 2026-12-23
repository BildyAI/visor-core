import assert from "node:assert/strict";
import { existsSync, lstatSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { openVisor } from "../../src/index.ts";
import type { ContextSnapshot } from "../../src/index.ts";

import { group } from "./fixture.ts";
import { median, timed } from "./measure.ts";
import { queries, repository, scope, verifyContext, verifyLinks, verifySearch } from "./verify.ts";

function diskUsage(root: string) {
  let bytes = 0;
  let allocatedBytes = 0;
  for (const entry of readdirSync(root, { recursive: true, withFileTypes: true })) {
    if (entry.isFile()) {
      const stat = lstatSync(join(entry.parentPath, entry.name));
      bytes += stat.size;
      allocatedBytes += stat.blocks * 512;
    }
  }

  return { bytes, allocatedBytes };
}

function recover(state: string, groups: number, context: ContextSnapshot, cacheFiles: string[]) {
  const cache = join(state, "cache");
  rmSync(cache, { recursive: true });
  assert.ok(!existsSync(cache));
  const reopened = openVisor(state);
  try {
    const { revision, modelId, contextId } = context;
    assert.deepEqual(reopened.readContext(scope, { revision, contextId }), context);
    assert.ok(!existsSync(cache));
    const recovery = timed(() => verifySearch(reopened, revision, modelId));
    verifyLinks(reopened, revision, groups);
    assert.deepEqual(readdirSync(cache).sort(), cacheFiles);

    return recovery.ms;
  } finally {
    reopened.close();
  }
}

function measure(root: string, state: string, groups: number, searches: number) {
  assert.ok(!existsSync(state));
  const input = { root, repository, ref: "synthetic" };
  const cache = join(state, "cache");
  const { result: visor, ms: openMs } = timed(() => openVisor(state, { vaultDiscovery: { allowedRoots: [root] } }));
  let measured;
  try {
    const cold = timed(() => visor.indexDirectory(scope, input));
    const coldPeakRssKiB = process.resourceUsage().maxRSS;
    const coldHeapBytes = process.memoryUsage().heapUsed;
    const { revision, modelId, selection } = cold.result;
    const coldState = diskUsage(state);
    const repeat = timed(() => visor.indexDirectory(scope, input));
    assert.deepEqual(repeat.result, cold.result);

    const query = queries(revision);
    const firstSearch = timed(() => visor.findModules(scope, query.modules));
    const pairs = Array.from({ length: searches }, () => ({
      modules: timed(() => visor.findModules(scope, query.modules)).ms,
      notes: timed(() => visor.findNotes(scope, query.notes)).ms,
    }));
    const searchPeakRssKiB = process.resourceUsage().maxRSS;
    const measuredState = diskUsage(state);
    const cacheBefore = diskUsage(cache);
    assert.ok(cacheBefore.bytes > 0);
    verifySearch(visor, revision, modelId);
    verifyLinks(visor, revision, groups);
    const context = visor.getContext(scope, {
      revision,
      modelId,
      moduleIds: [group(0).module],
      include: ["dependencies", "tests", "architecture"],
    });
    verifyContext(context);
    measured = {
      context,
      cacheFiles: readdirSync(cache).sort(),
      metrics: {
        revision,
        modelId,
        selection,
        openMs,
        coldIndexMs: cold.ms,
        repeatIndexMs: repeat.ms,
        firstModuleSearchMs: firstSearch.ms,
        moduleSearchMs: median(pairs.map(({ modules }) => modules)),
        noteSearchMs: median(pairs.map(({ notes }) => notes)),
        coldPeakRssKiB,
        coldHeapBytes,
        searchPeakRssKiB,
        coldState,
        measuredState,
        cache: cacheBefore,
      },
    };
  } finally {
    visor.close();
  }
  const recoverySearchCheckMs = recover(state, groups, measured.context, measured.cacheFiles);

  return { ...measured.metrics, recoverySearchCheckMs };
}

const [root, groupCount, searchCount] = process.argv.slice(2);
assert.ok(root && groupCount && searchCount);
const dir = mkdtempSync(join(tmpdir(), "visor-bench-state-"));
try {
  const result = measure(root, join(dir, "state"), Number(groupCount), Number(searchCount));
  process.stdout.write(JSON.stringify(result));
} finally {
  rmSync(dir, { recursive: true });
}
