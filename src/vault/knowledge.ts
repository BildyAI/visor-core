import { posix } from "node:path";

import { VisorError } from "../contract.ts";
import type { Model } from "../contract.ts";
import { deriveDirectly, parseDirectly } from "../core/ports.ts";
import type { DeriveFile, ExtractKnowledge, ParseFile, SourceFiles } from "../core/ports.ts";
import type { Knowledge, Note } from "../core/vault.ts";

import { markdownResolver, parseDocumentFacts } from "./markdown.ts";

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

function addNote(notes: Note[], ids: Set<string>, note: Note) {
  const { id } = note.properties;
  if (typeof id === "string") {
    if (ids.has(id)) {
      throw new VisorError("invalid-input");
    }
    ids.add(id);
  }
  notes.push(note);
}

function parseMarkdown(files: SourceFiles, parse: ParseFile, derive: DeriveFile) {
  const paths = new Set(files.map(({ path }) => path));
  const resolve = markdownResolver(paths);
  const ids = new Set<string>();
  const mentions: Model["notes"] = [];
  const result: Knowledge = { notes: [], links: [], broken: [] };

  try {
    for (const { path, content } of files.filter((file) => /\.md$/iu.test(file.path))) {
      const { note, lines } = parse("vault-markdown", content, () => parseDocumentFacts(content));
      addNote(result.notes, ids, { path, ...note });
      const { hits, broken } = derive("links", path, (watch) => {
        const unresolved: string[] = [];
        const matches = lines.map(({ targets }) => {
          const unique = new Set<string>();
          for (const { wiki, target, literal } of targets) {
            if (literal) {
              watch(literal);
            }
            const to = literal ? paths.has(literal) && literal : resolve(path, target, wiki, watch);
            if (to) {
              unique.add(to);
            } else if (!literal && target && !/^[a-z]+:|^\/\//iu.test(target)) {
              unresolved.push(target);
            }
          }

          return [...unique];
        });

        return { hits: matches, broken: unresolved };
      });
      for (const [index, targets] of hits.entries()) {
        const text = lines[index]?.text;
        for (const to of targets) {
          result.links.push({ from: path, to, kind: "link" });
          if (text !== undefined) {
            mentions.push({ moduleId: to, path, text });
          }
        }
      }
      for (const target of broken) {
        result.broken.push({ from: path, target });
      }
    }
  } catch {
    throw new VisorError("invalid-input");
  }

  return { ...result, mentions };
}

export const knowledge: ExtractKnowledge = (files, modules, vault, parse = parseDirectly, derive = deriveDirectly) => {
  if (vault) {
    return parseMarkdown(files, parse, derive);
  }
  const mentions = extractNotes(files, modules, parse);

  return {
    notes: [],
    mentions,
    links: mentions.map(({ moduleId, path }) => ({ from: path, to: moduleId, kind: "link" })),
    broken: [],
  };
};
