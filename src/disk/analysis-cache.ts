import { createHmac, randomBytes } from "node:crypto";
import { lstatSync, mkdtempSync, renameSync, rmSync } from "node:fs";
import { join } from "node:path";

import { z } from "zod";

import type { ParseBatch, Ports } from "../core/ports.ts";

import { analysisBatch } from "./analysis-batch.ts";
import type { AnalysisState } from "./analysis-batch.ts";
import { directory, diskCache, readText, writeText } from "./files.ts";

const version = 1;
const manifestSchema = z.strictObject({
  version: z.literal(version),
  analyzer: z.tuple([z.number(), z.string(), z.string()]),
  parameters: z.enum(["vault", "provided"]),
  resolution: z.strictObject({ version: z.number(), paths: z.array(z.string()) }).optional(),
  entries: z.array(z.tuple([z.string(), z.unknown()])),
});

function signingKey(root: string) {
  const folder = join(root, "analysis-cache-key");
  directory(root);
  if (!lstatSync(folder, { throwIfNoEntry: false })) {
    const temporary = mkdtempSync(join(root, ".analysis-key-"));
    try {
      writeText(join(temporary, "key"), randomBytes(32).toString("hex"));
      try {
        renameSync(temporary, folder);
      } catch (error) {
        if (!lstatSync(folder, { throwIfNoEntry: false })) {
          throw error;
        }
      }
    } finally {
      rmSync(temporary, { recursive: true, force: true });
    }
  }
  directory(folder);
  const key = readText(join(folder, "key"));
  if (!/^[0-9a-f]{64}$/u.test(key)) {
    throw new Error("Повреждён ключ кэша разбора.");
  }

  return Buffer.from(key, "hex");
}

type Manifest = z.infer<typeof manifestSchema>;

function memoryBatches(): ParseBatch {
  const recent = new Map<string, AnalysisState>();

  return (owner, vault, files) => {
    if (!vault) {
      return undefined;
    }
    const previous = recent.get(owner);
    const entries = previous?.entries ?? new Map<string, unknown>();
    const { state, ...batch } = analysisBatch(files, vault, entries, previous?.resolution);

    return {
      ...batch,
      save() {
        const current = state();
        if (current) {
          recent.delete(owner);
          recent.set(owner, current);
          if (recent.size > 8) {
            const first = recent.keys().next();
            if (!first.done) {
              recent.delete(first.value);
            }
          }
        }
      },
    };
  };
}

export function analysisCache(
  root: string | undefined,
  digest: Ports["digest"],
  analyzer: readonly [number, string, string],
): ParseBatch {
  if (!root) {
    return memoryBatches();
  }
  const cache = diskCache(root, "analysis-cache");

  return (owner, vault, files) => {
    const parameters = vault ? "vault" : "provided";
    const slot = digest(JSON.stringify([owner, parameters]));
    let previous: Manifest | undefined;
    let key: Buffer | undefined;

    function sign(secret: Buffer, body: string) {
      return createHmac("sha256", secret).update(slot).update(body).digest("hex");
    }

    try {
      key = signingKey(root);
      const stored = cache.read(slot);
      if (stored) {
        const body = stored.slice(65);
        if (stored[64] === "\n" && stored.slice(0, 64) === sign(key, body)) {
          const content = manifestSchema.parse(JSON.parse(body));
          if (content.parameters === parameters && content.analyzer.every((value, i) => value === analyzer[i])) {
            previous = content;
          }
        }
      }
    } catch {
      // Ошибка чтения или разбора обрабатывается как промах.
    }
    if (!key) {
      return undefined;
    }
    const { state, ...batch } = analysisBatch(files, vault, new Map(previous?.entries), previous?.resolution);

    return {
      ...batch,
      save() {
        const current = state();
        if (current) {
          const { entries, resolution } = current;
          const body = JSON.stringify({ version, analyzer, parameters, resolution, entries: [...entries] });
          cache.write(slot, `${sign(key, body)}\n${body}`);
        }
      },
    };
  };
}
