import { lstatSync } from "node:fs";
import { dirname, join } from "node:path";

import { z } from "zod";

import type { ModelRecord, Persistence, Ports } from "./core/ports.ts";
import { knowledgeSchema } from "./core/vault.ts";
import { journal } from "./disk/commit.ts";
import { directory, diskCache, signature, syncDirectory } from "./disk/files.ts";

const saved = z.strictObject({ id: z.string(), body: z.string() });
const receipt = saved.extend({
  analysis: z.string().min(1),
  selection: z.string().min(1),
  knowledge: knowledgeSchema,
  indexHash: z.string().regex(/^[0-9a-f]{64}$/u),
});

export function disk(root: string, digest: Ports["digest"]): Persistence {
  const { location, read, publish } = journal(root, digest);
  const recent = new Map<string, { stamp: string; record: ModelRecord }>();

  function lookup(kind: "models" | "contexts", key: string) {
    const path = location(kind, key);
    if (!lstatSync(path, { throwIfNoEntry: false })) {
      return undefined;
    }
    directory(path);
    syncDirectory(dirname(path));

    return path;
  }

  return {
    models: {
      read(owner, revision) {
        const key = digest(JSON.stringify([owner, revision]));
        const path = lookup("models", key);
        if (!path) {
          return undefined;
        }
        const stamp = [
          signature(join(path, "record.json")),
          signature(join(path, "audit.json")),
        ].join("/");
        const item = recent.get(key);
        if (item?.stamp === stamp) {
          return item.record;
        }
        const record = receipt.parse(read(path, key, owner));
        if (recent.size >= 8) {
          const first = recent.keys().next();
          if (!first.done) {
            recent.delete(first.value);
          }
        }
        recent.set(key, { stamp, record });

        return record;
      },
    },
    snapshots: {
      read(owner, id) {
        const key = digest(JSON.stringify([owner, id]));
        const path = lookup("contexts", key);

        return path ? saved.parse(read(path, key, owner)) : undefined;
      },
    },
    audit: {
      append(entry) {
        publish(entry);
      },
    },
    commit: (change, entry) => publish(entry, change),
    cache: diskCache(root),
    close: () => recent.clear(),
  };
}
