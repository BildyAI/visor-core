import { randomUUID } from "node:crypto";
import { lstatSync, mkdtempSync, renameSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";

import { z } from "zod";

import { PublishedError } from "../core/ports.ts";
import type { AuditEntry, Change, Ports } from "../core/ports.ts";

import { directory, readText, syncDirectory, writeText } from "./files.ts";

const successSchema = z.strictObject({
  version: z.literal(1),
  key: z.string(),
  entry: z.strictObject({
    time: z.iso.datetime(),
    subject: z.string().min(1),
    owner: z.string(),
    method: z.enum(["index", "indexVault", "indexDirectory", "visor.getContext", "import"]),
    requestId: z.string().min(1),
    outcome: z.literal("ok"),
  }),
  recordHash: z.string(),
  checksum: z.string(),
});

export function journal(root: string, digest: Ports["digest"]) {
  const history = join(root, "history");

  function location(kind: Change["kind"] | "events", key: string) {
    const folder = join(history, kind);
    directory(root);
    directory(history);
    directory(folder);

    return join(folder, key);
  }

  function publish(entry: AuditEntry, change?: Change) {
    const key = change
      ? digest(JSON.stringify([entry.owner, change.kind === "models" ? change.revision : change.record.id]))
      : randomUUID();
    const destination = location(change?.kind ?? "events", key);
    const folder = dirname(destination);
    const staging = mkdtempSync(join(folder, ".pending-"));
    let published = false;
    try {
      const record = change ? JSON.stringify(change.record) : undefined;
      const data = { version: 1, key, entry, recordHash: record ? digest(record) : null };
      if (record) {
        writeText(join(staging, "record.json"), record);
      }
      writeText(join(staging, "audit.json"), JSON.stringify({ ...data, checksum: digest(JSON.stringify(data)) }));
      syncDirectory(staging);
      try {
        renameSync(staging, destination);
        published = true;
      } catch (error) {
        // POSIX запрещает заменять непустой каталог. Победителя проверяет вызывающий сценарий.
        if (change && lstatSync(destination, { throwIfNoEntry: false })?.isDirectory()) {
          return false;
        }
        throw error;
      }
      try {
        syncDirectory(folder);
      } catch (error) {
        throw new PublishedError("Не подтверждена синхронизация каталога.", { cause: error });
      }

      return true;
    } finally {
      if (!published) {
        rmSync(staging, { recursive: true, force: true });
      }
    }
  }

  function read(path: string, key: string, owner: string) {
    const text = readText(join(path, "record.json"));
    const audit = successSchema.parse(JSON.parse(readText(join(path, "audit.json"))));
    const { checksum, ...data } = audit;
    if (digest(JSON.stringify(data)) !== checksum || data.key !== key
      || data.recordHash !== digest(text) || data.entry.owner !== owner) {
      throw new Error("Повреждена история Visor.");
    }

    return JSON.parse(text) as unknown;
  }

  return { location, publish, read };
}
