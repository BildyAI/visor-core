import { closeSync, constants, fstatSync, lstatSync, openSync, readSync, realpathSync } from "node:fs";
import type { BigIntStats } from "node:fs";
import { join, resolve, sep } from "node:path";

import { VisorError } from "../contract.ts";
import type { VaultInput } from "../core/vault.ts";
import { vaultReadLimits } from "../core/vault.ts";

import { excludedVaultSegment, sensitiveVaultName, vaultExtension } from "./policy.ts";
import { treeId } from "./tree.ts";

export function stampOf(stat: BigIntStats | undefined) {
  return stat && [stat.dev, stat.ino, stat.mode, stat.nlink, stat.ctimeNs, stat.mtimeNs, stat.size].join("/");
}

export function directoryId(stat: BigIntStats | undefined) {
  return stat?.isDirectory() ? `${stat.dev}/${stat.ino}` : undefined;
}

export function unchanged(stamps: ReadonlyMap<string, string | undefined>) {
  return [...stamps].every(([filename, stamp]) =>
    stampOf(lstatSync(filename, { bigint: true, throwIfNoEntry: false })) === stamp);
}

export function vaultRoot(root: string, storage?: string) {
  const base = realpathSync.native(root);
  if (base === sep || base !== resolve(root) || !lstatSync(base).isDirectory()
    || (storage && (storage === base || storage.startsWith(base + sep) || base.startsWith(storage + sep)))) {
    throw new VisorError("invalid-input");
  }

  return base;
}

function checkPath(root: string, path: string) {
  if (!path.isWellFormed() || !vaultExtension.test(path) || sensitiveVaultName.test(path.split("/").at(-1) ?? "")) {
    throw new VisorError("invalid-input");
  }
  let current = root;
  for (const part of path.split("/")) {
    if (excludedVaultSegment(part)) {
      throw new VisorError("invalid-input");
    }
    current = join(current, part);
    if (lstatSync(current).isSymbolicLink()) {
      throw new VisorError("invalid-input");
    }
  }
  const stat = lstatSync(current, { bigint: true });
  if (!stat.isFile() || stat.nlink !== 1n || stat.size > vaultReadLimits.maxFileBytes
    || realpathSync.native(current) !== current) {
    throw new VisorError("invalid-input");
  }

  return { current, stamp: stampOf(stat) };
}

function readFile(root: string, path: string, remaining: number, expected?: ReadonlyMap<string, string | undefined>) {
  const { current, stamp } = checkPath(root, path);
  if (expected && expected.get(current) !== stamp) {
    throw new VisorError("stale-revision");
  }
  const fd = openSync(current, constants.O_NOFOLLOW + constants.O_NONBLOCK);
  try {
    const stat = fstatSync(fd, { bigint: true });
    if (stampOf(stat) !== stamp
      || stat.size > remaining || checkPath(root, path).stamp !== stamp) {
      throw new VisorError("invalid-input");
    }
    const bytes = Buffer.alloc(Number(stat.size));
    if (readSync(fd, bytes) !== bytes.length || bytes.includes(0)) {
      throw new VisorError("invalid-input");
    }
    const content = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
    if (/^(?:<{7} |>{7} )/mu.test(content)) {
      throw new VisorError("invalid-input");
    }

    return { stamp, bytes: bytes.length, file: { path, content } };
  } finally {
    closeSync(fd);
  }
}

export function vaultFiles(storage?: string) {
  return ({ root, paths, repository, ref }: VaultInput, expected?: ReadonlyMap<string, string | undefined>) => {
    try {
      const base = vaultRoot(root, storage);
      let remaining = vaultReadLimits.maxTotalBytes;
      const batch = paths.map((path) => {
        const result = readFile(base, path, remaining, expected);
        remaining -= result.bytes;

        return result;
      });
      const files = batch.map(({ file, stamp }) => {
        if (checkPath(base, file.path).stamp !== stamp) {
          throw new VisorError("stale-revision");
        }

        return file;
      });

      return { revision: { repository, ref, sha: treeId(files) }, files };
    } catch (error) {
      throw error instanceof VisorError ? error : new VisorError("invalid-input");
    }
  };
}
