import { posix } from "node:path";

import type { Model } from "../contract.ts";
import { parseDirectly } from "../core/ports.ts";
import type { ExtractKnowledge, ParseFile, SourceFiles } from "../core/ports.ts";

import { parseMarkdown } from "./markdown.ts";

function parseLegacy(content: string) {
  return content.split(/\r?\n/u).flatMap((line) => {
    const references = [...line.matchAll(/\]\(([^)#\s]+)(?:#[^)]*)?\)|\x60([^\x60]+)\x60/gu)]
      .map(([, link, literal]) => ({ link, literal }));

    return references.length ? [{ text: line.trim(), references }] : [];
  });
}

// Порядок старых упоминаний входит в modelId v1.
function extractNotes(files: SourceFiles, modules: Set<string>, parse: ParseFile): Model["notes"] {
  const notes: Model["notes"] = [];
  for (const { path, content } of files.filter((file) => /\.md$/iu.test(file.path))) {
    for (const { text, references } of parse("legacy-markdown", content, () => parseLegacy(content))) {
      const targets = new Set<string>();
      for (const { link, literal } of references) {
        if (link) {
          targets.add(posix.join(posix.dirname(path), link));
        }
        if (literal) {
          targets.add(literal);
        }
      }
      for (const moduleId of targets) {
        if (modules.has(moduleId)) {
          notes.push({ moduleId, path, text });
        }
      }
    }
  }

  return notes;
}

export const knowledge: ExtractKnowledge = (files, modules, vault, parse = parseDirectly) => {
  if (vault) {
    return parseMarkdown(files, parse);
  }
  const mentions = extractNotes(files, modules, parse);

  return {
    notes: [],
    mentions,
    links: mentions.map(({ moduleId, path }) => ({ from: path, to: moduleId, kind: "link" })),
    broken: [],
  };
};
