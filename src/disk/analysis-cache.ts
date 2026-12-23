import { createHash, createHmac, randomBytes } from "node:crypto";
import { lstatSync, mkdtempSync, renameSync, rmSync } from "node:fs";
import { join } from "node:path";

import { z } from "zod";

import type { ParseBatch, ParseFile, Ports } from "../core/ports.ts";

import { directory, diskCache, readText, writeText } from "./files.ts";

const version = 1;
const manifestSchema = z.strictObject({
  version: z.literal(version),
  analyzer: z.tuple([z.number(), z.string(), z.string()]),
  parameters: z.enum(["vault", "provided"]),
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

export function analysisCache(
  root: string,
  digest: Ports["digest"],
  analyzer: readonly [number, string, string],
): ParseBatch {
  const cache = diskCache(root, "analysis-cache");

  return (owner, vault) => {
    const parameters = vault ? "vault" : "provided";
    const slot = digest(JSON.stringify([owner, parameters]));
    const current = new Map<string, unknown>();
    let previous = new Map<string, unknown>();
    let key: Buffer | undefined;
    let changed = false;

    function sign(secret: Buffer, body: string) {
      return createHmac("sha256", secret).update(slot).update(body).digest("hex");
    }

    try {
      key = signingKey(root);
      const stored = cache.read(slot);
      if (stored) {
        const body = stored.slice(65);
        if (stored[64] === "\n" && stored.slice(0, 64) === sign(key, body)) {
          const storedManifest = manifestSchema.parse(JSON.parse(body));
          if (storedManifest.parameters === parameters
            && storedManifest.analyzer.every((value, i) => value === analyzer[i])) {
            previous = new Map(storedManifest.entries);
          }
        }
      }
    } catch {
      // Ошибка чтения или разбора обрабатывается как промах.
    }

    const parse: ParseFile = <T>(kind: string, content: string, analyze: () => T): T => {
      if (!key) {
        return analyze();
      }
      const hash = createHash("sha256").update(content, "utf16le").digest("hex");
      const id = `${kind}:${hash}`;
      // Подписанные данные того же анализатора используют один тип результата для каждого kind.
      // eslint-disable-next-line @typescript-eslint/no-unsafe-type-assertion
      const hit = (current.get(id) ?? previous.get(id)) as T | undefined;
      const value = hit ?? analyze();
      current.set(id, value);
      changed ||= hit === undefined;

      return value;
    };

    return {
      parse,
      save() {
        if (key && (changed || current.size !== previous.size)) {
          try {
            const body = JSON.stringify({ version, analyzer, parameters, entries: [...current] });
            cache.write(slot, `${sign(key, body)}\n${body}`);
          } catch {
            // Готовая модель пригодна для фиксации при недоступном кэше.
          }
        }
      },
    };
  };
}
