import { closeSync, constants, fstatSync, lstatSync, openSync, readSync, realpathSync } from "node:fs";
import { join, resolve, sep } from "node:path";

import { VisorError } from "../contract.ts";
import type { LoadFiles } from "../core/ports.ts";

import { treeId } from "./tree.ts";

const excluded = /^(?:node_modules|vendor|dist|build|coverage|out|target|secrets?|credentials?|private[-_]?keys?)$/iu;
const sensitive = /(?:^|[._-])(?:secrets?|credentials?|passwords?|tokens?|id_rsa|id_ed25519|env)(?:[._-]|$)/iu;
const maxFile = 1024 * 1024;

function checkPath(root: string, path: string) {
  if (!path.isWellFormed() || !/\.(?:md|[cm]?[jt]s|[jt]sx)$/iu.test(path)
    || sensitive.test(path.split("/").at(-1) ?? "")) {
    throw new VisorError("invalid-input");
  }
  let current = root;
  for (const part of path.split("/")) {
    if (part.startsWith(".") || excluded.test(part)) {
      throw new VisorError("invalid-input");
    }
    current = join(current, part);
    if (lstatSync(current).isSymbolicLink()) {
      throw new VisorError("invalid-input");
    }
  }
  const stat = lstatSync(current, { bigint: true });
  if (!stat.isFile() || stat.nlink !== 1n || stat.size > maxFile || realpathSync.native(current) !== current) {
    throw new VisorError("invalid-input");
  }

  return { current, stamp: [stat.dev, stat.ino, stat.ctimeNs, stat.mtimeNs, stat.size].join("/") };
}

function readFile(root: string, path: string, remaining: number) {
  const { current, stamp } = checkPath(root, path);
  const fd = openSync(current, constants.O_NOFOLLOW + constants.O_NONBLOCK);
  try {
    const stat = fstatSync(fd, { bigint: true });
    if ([stat.dev, stat.ino, stat.ctimeNs, stat.mtimeNs, stat.size].join("/") !== stamp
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

export function vaultFiles(storage?: string): LoadFiles {
  return ({ root, paths, repository, ref }) => {
    try {
      const base = realpathSync.native(root);
      if (base === sep || base !== resolve(root) || !lstatSync(base).isDirectory()
        || (storage && (storage === base || storage.startsWith(base + sep) || base.startsWith(storage + sep)))) {
        throw new VisorError("invalid-input");
      }
      let remaining = 16 * maxFile;
      const batch = paths.map((path) => {
        const result = readFile(base, path, remaining);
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
