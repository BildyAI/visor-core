import { createHash } from "node:crypto";
import { posix } from "node:path";

import type { DeriveFile, ParseFile, SourceFiles } from "../core/ports.ts";

const resolutionVersion = 1;
export interface Resolution {
  version: number;
  paths: string[];
}
export interface AnalysisState {
  resolution: Resolution | undefined;
  entries: Map<string, unknown>;
}

function uniqueNames(paths: Set<string>) {
  const names = new Map<string, string | undefined>();
  for (const path of paths) {
    const name = `\0${posix.basename(path)}`;
    names.set(name, names.has(name) ? undefined : path);
  }

  return names;
}

function changedTargets(paths: string[], previous: string[]) {
  const before = new Set(previous);
  const after = new Set(paths);
  const changed = new Set([
    ...previous.filter((path) => !after.has(path)),
    ...paths.filter((path) => !before.has(path)),
  ]);
  if (changed.size) {
    const oldNames = uniqueNames(before);
    const newNames = uniqueNames(after);
    for (const path of [...changed]) {
      const name = `\0${posix.basename(path)}`;
      if (oldNames.get(name) !== newNames.get(name)) {
        changed.add(name);
      }
    }
  }

  return changed;
}

export function analysisBatch(files: SourceFiles, vault: boolean, previous: Map<string, unknown>, old?: Resolution) {
  const paths = vault ? files.map(({ path }) => path) : [];
  const resolution = vault ? { version: resolutionVersion, paths } : undefined;
  const compatible = old?.version === resolutionVersion;
  const affected = compatible ? changedTargets(paths, old.paths) : new Set<string>();
  const contents = new Map(vault ? files.map(({ path, content }) => [path, content]) : []);
  const hashes = new Map<string, string>();
  const current = new Map<string, unknown>();
  let changed = vault && (!compatible || affected.size > 0);

  function hash(content: string) {
    const hit = hashes.get(content);
    if (hit !== undefined) {
      return hit;
    }
    const value = createHash("sha256").update(content, "utf16le").digest("hex");
    hashes.set(content, value);

    return value;
  }

  function fact<T>(id: string, build: () => T, valid = (_value: T) => true): T {
    // Подписанные данные того же анализатора используют один тип результата для каждого ключа.
    // eslint-disable-next-line @typescript-eslint/no-unsafe-type-assertion
    const hit = (current.get(id) ?? previous.get(id)) as T | undefined;
    const reuse = hit !== undefined && valid(hit);
    const value = reuse ? hit : build();
    current.set(id, value);
    changed ||= !reuse;

    return value;
  }

  const parse: ParseFile = (kind, content, build) => fact(`${kind}:${hash(content)}`, build);
  const derive: DeriveFile = (kind, path, build) => {
    const content = contents.get(path);
    if (content === undefined) {
      return build(() => undefined);
    }
    const fingerprint = kind === "module-search" ? "" : hash(content);
    const id = `\0${kind}:${fingerprint}:${path}`;

    return fact(id, () => {
      const targets = new Set<string>();
      const value = build((target, basename) => targets.add(basename ? `\0${target}` : target));

      return { targets: [...targets], value };
    }, ({ targets }) => compatible && (affected.size === 0 || !targets.some((target) => affected.has(target)))).value;
  };

  return {
    parse,
    ...(vault && { derive }),
    state: (): AnalysisState | undefined =>
      changed || current.size !== previous.size ? { resolution, entries: current } : undefined,
  };
}
