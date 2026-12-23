import { posix } from "node:path";

import type { Model } from "../contract.ts";
import type { ExtractKnowledge, SourceFiles } from "../core/ports.ts";

import { parseMarkdown } from "./markdown.ts";

// Порядок старых упоминаний входит в modelId v1.
function extractNotes(files: SourceFiles, modules: Set<string>): Model["notes"] {
  const notes: Model["notes"] = [];
  for (const { path, content } of files) {
    if (!/\.md$/iu.test(path)) {
      // eslint-disable-next-line no-continue -- Пропускаем исходники без создания копии списка файлов.
      continue;
    }
    for (const line of content.split(/\r?\n/u)) {
      const references = new Set<string>();
      for (const match of line.matchAll(/\]\(([^)#\s]+)(?:#[^)]*)?\)|\x60([^\x60]+)\x60/gu)) {
        const [, link, literal] = match;
        if (link) {
          references.add(posix.join(posix.dirname(path), link));
        }
        if (literal) {
          references.add(literal);
        }
      }
      for (const moduleId of references) {
        if (modules.has(moduleId)) {
          notes.push({ moduleId, path, text: line.trim() });
        }
      }
    }
  }

  return notes;
}

export const knowledge: ExtractKnowledge = (files, modules, vault) => {
  if (vault) {
    return parseMarkdown(files);
  }
  const mentions = extractNotes(files, modules);

  return {
    notes: [],
    mentions,
    links: mentions.map(({ moduleId, path }) => ({ from: path, to: moduleId, kind: "link" })),
    broken: [],
  };
};
