import { posix } from "node:path";

import { parseDocument, visit } from "yaml";

import { VisorError } from "../contract.ts";
import type { Model } from "../contract.ts";
import type { SourceFiles } from "../core/ports.ts";
import { properties } from "../core/vault.ts";
import type { Knowledge, Note } from "../core/vault.ts";

function parseNote(path: string, content: string): Note {
  const lines = content.replace(/^\uFEFF/u, "").split(/\r?\n/u);
  if (lines[0]?.trimEnd() !== "---") {
    return { path, properties: {}, text: content };
  }
  const end = lines.findIndex((line, index) => index > 0 && line.trimEnd() === "---");
  const header = lines.slice(1, end).join("\n");
  if (end < 0 || header.length > 65536) {
    throw new VisorError("invalid-input");
  }
  const document = parseDocument(header, { schema: "core", resolveKnownTags: false, stringKeys: true });
  if (document.errors.length || document.warnings.length) {
    throw new VisorError("invalid-input");
  }
  visit(document, (_, node) => {
    if (node && typeof node === "object" && (("tag" in node && node.tag) || ("anchor" in node && node.anchor))) {
      throw new VisorError("invalid-input");
    }
  });
  const values: unknown = document.toJS({ maxAliasCount: 0 });
  if (values && typeof values === "object" && Object.hasOwn(values, "__proto__")) {
    throw new VisorError("invalid-input");
  }
  const data = properties.parse(values ?? {});
  if (Object.hasOwn(data, "id") && (typeof data.id !== "string" || !data.id.trim())) {
    throw new VisorError("invalid-input");
  }

  return { path, properties: data, text: lines.slice(end + 1).join("\n") };
}

function resolver(paths: Set<string>) {
  const names = new Map<string, string | undefined>();
  for (const path of paths) {
    const name = posix.basename(path);
    names.set(name, names.has(name) ? undefined : path);
  }

  return (from: string, target: string, wiki: boolean) => {
    if (/^[/\\]|[\\:]/u.test(target)) {
      return undefined;
    }
    const relative = posix.join(posix.dirname(from), target);
    const options = wiki && !target.startsWith(".") ? [target, relative] : [relative];
    for (const candidate of options) {
      if (paths.has(candidate)) {
        return candidate;
      }
      if (paths.has(`${candidate}.md`)) {
        return `${candidate}.md`;
      }
    }

    return wiki ? names.get(target) ?? names.get(`${target}.md`) : undefined;
  };
}

const references = /\[\[([^\x5b\]\n|#]+)(?:[#|][^\]\n]*)?\]\]|\]\(([^)#]+)(?:#[^)]*)?\)|`([^`]+)`/gu;

export function parseMarkdown(files: SourceFiles): Knowledge & { mentions: Model["notes"] } {
  const paths = new Set(files.map(({ path }) => path));
  const resolve = resolver(paths);
  const ids = new Set<string>();
  const mentions: Model["notes"] = [];
  const result: Knowledge = { notes: [], links: [], broken: [] };

  function scan(path: string, line: string, prose: boolean) {
    if (line.length > 16384) {
      throw new VisorError("invalid-input");
    }
    const hits = new Set<string>();
    for (const [, wiki, link, literal] of line.matchAll(references)) {
      const target = (wiki ?? link ?? "").trim().replaceAll("%20", " ");
      const to = literal ? paths.has(literal) && literal : resolve(path, target, wiki !== undefined);
      if (to) {
        hits.add(to);
      } else if (!literal && target && !/^[a-z]+:|^\/\//iu.test(target)) {
        result.broken.push({ from: path, target });
      }
    }
    for (const to of hits) {
      result.links.push({ from: path, to, kind: "link" });
      if (prose) {
        mentions.push({ moduleId: to, path, text: line.trim() });
      }
    }
  }

  try {
    for (const { path, content } of files) {
      if (/\.md$/iu.test(path)) {
        const note = parseNote(path, content);
        const { id } = note.properties;
        if (typeof id === "string") {
          if (ids.has(id)) {
            throw new VisorError("invalid-input");
          }
          ids.add(id);
        }
        result.notes.push(note);
        for (const value of Object.values(note.properties).flat()) {
          if (typeof value === "string") {
            scan(path, value, false);
          }
        }
        for (const line of note.text.split(/\r?\n/u)) {
          scan(path, line, true);
        }
      }
    }
  } catch {
    throw new VisorError("invalid-input");
  }

  return { ...result, mentions };
}
