import { lstatSync, opendirSync, realpathSync } from "node:fs";
import type { Dirent } from "node:fs";
import { dirname, join, resolve, sep } from "node:path";

import { pathSchema, VisorError } from "../contract.ts";
import { VaultDiscoveryLimitError, vaultReadLimits } from "../core/vault.ts";
import type { VaultDiscoveryLimits, VaultDiscoveryPolicy } from "../core/vault.ts";

import { directoryId, stampOf, vaultRoot } from "./files.ts";
import { ignoredByGit, ignoreLayer } from "./ignore.ts";
import type { IgnoreLayer } from "./ignore.ts";
import { excludedVaultSegment, sensitiveVaultName, vaultExtension } from "./policy.ts";

const defaults: VaultDiscoveryLimits = {
  ...vaultReadLimits,
  maxEntries: 50_000,
  maxDepth: 64,
  maxIgnoreBytes: 1024 * 1024,
};

interface Directory {
  prefix: string;
  depth: number;
  layers: readonly IgnoreLayer[];
}

function validPath(path: string) {
  return path.isWellFormed() && pathSchema.safeParse(path).success;
}

function bounds(overrides: VaultDiscoveryPolicy["limits"]) {
  const limits = { ...defaults, ...overrides };
  if (Object.values(limits).some((value) => !Number.isSafeInteger(value) || value < 0)
    || limits.maxFiles > vaultReadLimits.maxFiles || limits.maxFileBytes > vaultReadLimits.maxFileBytes
    || limits.maxTotalBytes > vaultReadLimits.maxTotalBytes) {
    throw new VisorError("invalid-input");
  }

  return limits;
}

export function localVaultDiscovery(
  { allowedRoots, excludePaths = [], limits: overrides }: VaultDiscoveryPolicy,
  storage?: string,
) {
  const limits = bounds(overrides);
  const allowed = new Set(allowedRoots);
  const excluded = new Set(excludePaths);
  if ([...excluded].some((path) => !validPath(path))) {
    throw new VisorError("invalid-input");
  }

  return (root: string, indexing = false) => {
    function check(limit: keyof VaultDiscoveryLimits, value: number) {
      if (value > limits[limit]) {
        throw new VaultDiscoveryLimitError(limit, limits[limit]);
      }
    }

    const paths: string[] = [];
    const directories = new Map<string, string>();
    const stamps = new Map<string, string | undefined>();
    function observe(filename: string) {
      const stat = lstatSync(filename, { bigint: true, throwIfNoEntry: false });
      stamps.set(filename, stampOf(stat));

      return stat;
    }
    let entries = 0;
    let totalBytes = 0;
    let ignoreBytes = 0;
    const stack: Directory[] = [{ prefix: "", depth: 0, layers: [] }];
    function visit(entry: Dirent, { prefix, depth, layers }: Directory) {
      const path = prefix + entry.name;
      const filename = join(root, path);
      if (filename === storage || excluded.has(path) || excludedVaultSegment(entry.name)
        || sensitiveVaultName.test(entry.name) || !validPath(path)) {
        return;
      }
      if (entry.isDirectory() && !ignoredByGit(layers, `${path}/`, true)) {
        check("maxDepth", depth + 1);
        stack.push({ prefix: `${path}/`, depth: depth + 1, layers });
      }
      if (entry.isFile() && vaultExtension.test(path) && !ignoredByGit(layers, path, false)) {
        const stat = observe(filename);
        if (!stat) {
          throw new VisorError("invalid-input");
        }
        if (stat.isFile() && stat.nlink === 1n && realpathSync.native(filename) === filename) {
          const size = Number(stat.size);
          check("maxFiles", paths.length + 1);
          check("maxFileBytes", size);
          totalBytes += size;
          check("maxTotalBytes", totalBytes);
          paths.push(path);
        }
      }
    }

    try {
      if (!allowed.has(root) || root !== resolve(root) || root === dirname(root)
        || (storage && (root === storage || root.startsWith(storage + sep)))) {
        throw new VisorError("invalid-input");
      }
      if (indexing) {
        vaultRoot(root, storage);
      }
      for (let next = stack.pop(); next; next = stack.pop()) {
        const { prefix, depth, layers } = next;
        const directory = resolve(root, prefix);
        const id = directoryId(observe(directory));
        if (id === undefined || realpathSync.native(directory) !== directory) {
          throw new VisorError("invalid-input");
        }
        directories.set(directory, id);
        const filename = join(directory, ".gitignore");
        const budget = limits.maxIgnoreBytes - ignoreBytes;
        const rules = ignoreLayer(filename, prefix, observe(filename), budget, limits.maxIgnoreBytes);
        ignoreBytes += rules?.bytes ?? 0;
        const current = { prefix, depth, layers: rules ? [...layers, rules.layer] : layers };
        const handle = opendirSync(directory);
        try {
          for (let entry = handle.readSync(); entry; entry = handle.readSync()) {
            entries += 1;
            check("maxEntries", entries);
            visit(entry, current);
          }
        } finally {
          handle.closeSync();
        }
      }
    } catch (error) {
      throw error instanceof VisorError ? error : new VisorError("invalid-input");
    }

    return { paths: paths.sort(), totalBytes, visitedEntries: entries, stamps, directories };
  };
}
